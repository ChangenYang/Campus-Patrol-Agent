from typing import Any
import json
import uuid

from app.config import AGENT_PROVIDER, DATA_DIR, GEMINI_API_KEY, GEMINI_MODEL, RULES_MD_PATH
from app.engine import (
    check_event_rules,
    create_or_append_event,
    dispatch_task,
    log_tool_call,
    mark_pending_dispatch,
    query_available_resources,
)
from app.video_engine import video_hub
from app.vision import discover_indoor_samples, get_sample_by_id, run_multimodal_detection


SYSTEM_PROMPT = """你是深圳河套学院教学科研综合楼夜间「人—机—摄协同巡检调度 Agent」。
你必须严格遵守以下工作规范：
1. 你不能编造检测结果、坐标、时间或资源状态，必须调用提供的确定性工具读取真实结果。
2. 每次巡检必须按顺序推进：
   (a) 先调用 tool_get_latest_pair 获取当前室内双模态画面及样例上下文；
   (b) 调用 tool_detect_rgb_x 执行 R01 信号可恢复性门控与检测、R02 空间多边形几何判定；
   (c) 调用 tool_check_event_rules 执行 R01/R02/R03/R06 确定性规则裁决；
   (d) 若规则要求创建或追加事件，调用 tool_create_or_append_event 落库；
   (e) 若需要调度复核（新创建且非仅日志），调用 tool_query_resources 查询在线、空闲且电量充足的机器人与保安；
   (f) R04 优先派单给可用机器人执行 ROBOT_VERIFY；若无可用机器人，按 R05 改派可用保安执行 GUARD_HANDLE；若二者均不可用，调用 tool_mark_pending_dispatch 标记待处理；
   (g) 如果 R01/R06 判定模态缺失或边界模糊，绝不能自动结案，需派单复核或等待补证。
3. 严禁宣称“检测到人即违规”，身份核实与最终结案必须留给授权保安。
4. 最后用简明中文汇报：触发了哪些规则编号（R01–R07）、调用了哪些工具、事件 ID 与当前状态、下一步由谁处置。
"""


class PatrolAgentSession:
    """绑定单次巡检 trace_id 的工具上下文，保证每次工具调用均真实写库留痕。"""

    def __init__(
        self,
        trace_id: str,
        sample_id: str | None = None,
        camera_id_override: str | None = None,
        sim_time_override: str | None = None,
        requested_inference_mode: str | None = None,
        uploaded_rgb: str | None = None,
        uploaded_aux: str | None = None,
        zone_id_override: str | None = None,
    ):
        self.trace_id = trace_id
        self.sample_id = sample_id
        self.camera_id_override = camera_id_override
        self.sim_time_override = sim_time_override
        self.requested_inference_mode = requested_inference_mode
        self.uploaded_rgb = uploaded_rgb
        self.uploaded_aux = uploaded_aux
        self.zone_id_override = zone_id_override

        self.current_pair: dict[str, Any] | None = None
        self.last_detection: dict[str, Any] | None = None
        self.last_rule_check: dict[str, Any] | None = None
        self.event_id: str = ""
        self.steps: list[dict[str, Any]] = []

    def _record(
        self,
        tool_name: str,
        inp: Any,
        out: Any,
        success: bool = True,
        err: str = "",
        rule_ids: list[str] | None = None,
        before_state: str = "",
        after_state: str = "",
    ):
        self.steps.append(
            {
                "tool_name": tool_name,
                "input": inp,
                "output": out,
                "success": success,
                "error": err,
                "rule_ids": rule_ids or [],
                "before_state": before_state,
                "after_state": after_state,
            }
        )
        log_tool_call(
            trace_id=self.trace_id,
            actor="agent",
            tool_name=tool_name,
            input_summary=inp,
            output_summary=out,
            event_id=self.event_id,
            success=success,
            error_msg=err,
            rule_ids=rule_ids,
            before_state=before_state,
            after_state=after_state,
        )

    # ===== 暴露给 Gemini / 规则引擎的标准确定性工具 =====
    def tool_get_latest_pair(self, camera_id: str = "C12-F3-R02") -> dict[str, Any]:
        """读取指定摄像头当前视频流抓拍帧或指定室内样例的最新 RGB + Depth/IR 图像对信息。"""
        cam_id = self.camera_id_override or camera_id
        if self.uploaded_rgb:
            pair = {
                "sample_id": "UPLOAD_CUSTOM",
                "title": "现场上传图像实测",
                "dataset": "Live Upload",
                "modality": "RGB-D/IR" if self.uploaded_aux else "RGB-Only",
                "camera_id": cam_id,
                "zone_id": self.zone_id_override or "F03-R02",
                "rgb_path": self.uploaded_rgb,
                "aux_path": self.uploaded_aux or "",
                "heatmap_path": "",
                "sim_time": self.sim_time_override or "2026-11-27 23:30:00",
                "preset_detections": [
                    {"label": "person", "conf": 0.87, "bbox_norm": [0.36, 0.26, 0.58, 0.80], "source": "live_upload_preset"}
                ],
            }
        elif self.camera_id_override and not self.sample_id:
            pair = video_hub.capture_current_pair(cam_id, DATA_DIR / "captures")
            if self.sim_time_override:
                pair["sim_time"] = self.sim_time_override
            if self.zone_id_override:
                pair["zone_id"] = self.zone_id_override
        else:
            sample = get_sample_by_id(self.sample_id) if self.sample_id else None
            if sample is None:
                all_s = discover_indoor_samples()
                sample = next((s for s in all_s if s["camera_id"] == cam_id), all_s[0] if all_s else None)
            if sample is None:
                out = {"ok": False, "error": "本地未找到可用室内样例"}
                self._record("get_latest_pair", {"camera_id": cam_id}, out, success=False, err=out["error"])
                return out
            pair = dict(sample)
            if self.sim_time_override:
                pair["sim_time"] = self.sim_time_override
            if self.zone_id_override:
                pair["zone_id"] = self.zone_id_override

        self.current_pair = pair
        summary = {
            "ok": True,
            "sample_id": pair["sample_id"],
            "title": pair["title"],
            "dataset": pair["dataset"],
            "modality": pair["modality"],
            "camera_id": pair["camera_id"],
            "zone_id": pair["zone_id"],
            "sim_time": pair["sim_time"],
            "has_rgb": bool(pair["rgb_path"]),
            "has_aux": bool(pair["aux_path"]),
        }
        self._record("get_latest_pair", {"camera_id": camera_id, "sample_id": self.sample_id}, summary)
        return summary

    def tool_detect_rgb_x(self, zone_id: str = "F03-R02") -> dict[str, Any]:
        """调用多模态感知工具执行 R01 信号质量门控、目标检测与 R02 空间区域几何判定。"""
        if not self.current_pair:
            self.tool_get_latest_pair()
        assert self.current_pair is not None
        z_id = zone_id or self.current_pair["zone_id"]
        res = run_multimodal_detection(
            rgb_path=self.current_pair["rgb_path"],
            aux_path=self.current_pair["aux_path"],
            zone_id=z_id,
            preset_detections=self.current_pair.get("preset_detections", []),
            requested_mode=self.requested_inference_mode,
            model_profile=self.current_pair.get("model_profile", "outdoor_rgbt"),
        )
        self.last_detection = res
        rules_hit = ["R01"] if res["quality_gate"]["complete"] else ["R01", "R06"]
        self._record("detect_rgb_x", {"zone_id": z_id, "sample_id": self.current_pair["sample_id"]}, res, rule_ids=rules_hit)
        return res

    def tool_check_event_rules(self) -> dict[str, Any]:
        """基于检测结果与时空规则执行 R01/R02/R03/R06 确定性规则裁决。"""
        if not self.current_pair or not self.last_detection:
            out = {"ok": False, "error": "请先调用 get_latest_pair 与 detect_rgb_x"}
            self._record("check_event_rules", {}, out, success=False, err=out["error"])
            return out
        res = check_event_rules(
            camera_id=self.current_pair["camera_id"],
            zone_id=self.current_pair["zone_id"],
            sim_time=self.current_pair["sim_time"],
            detection_result=self.last_detection,
        )
        self.last_rule_check = res
        self._record("check_event_rules", {"zone_id": self.current_pair["zone_id"], "sim_time": self.current_pair["sim_time"]}, res, rule_ids=res.get("rule_ids", []))
        return res

    def tool_create_or_append_event(self, summary: str = "") -> dict[str, Any]:
        """根据规则校验结果创建新事件或按 R03 关联已有未关闭事件追加证据。"""
        if not self.current_pair or not self.last_detection or not self.last_rule_check:
            out = {"ok": False, "error": "缺少前置检测或规则校验结果"}
            self._record("create_or_append_event", {"summary": summary}, out, success=False, err=out["error"])
            return out
        evidence_item = {
            "source": f"camera:{self.current_pair['camera_id']}",
            "sample_id": self.current_pair["sample_id"],
            "dataset": self.current_pair["dataset"],
            "modality": self.current_pair["modality"],
            "inference_mode": self.last_detection["inference_mode"],
            "overlay_url": self.last_detection["overlay_url"],
            "quality_gate": self.last_detection["quality_gate"],
            "detections": self.last_detection["detections"],
        }
        res = create_or_append_event(
            camera_id=self.current_pair["camera_id"],
            zone_id=self.current_pair["zone_id"],
            sim_time=self.current_pair["sim_time"],
            inference_mode=self.last_detection["inference_mode"],
            data_mode=self.current_pair["dataset"],
            rule_check=self.last_rule_check,
            evidence_item=evidence_item,
            summary=summary or self.last_rule_check.get("reason", ""),
        )
        self.event_id = res["event_id"]
        self._record(
            "create_or_append_event",
            {"summary": summary},
            res,
            rule_ids=res.get("rule_ids", []),
            before_state="NONE" if res["action"] == "created" else res["status"],
            after_state=res["status"],
        )
        return res

    def tool_query_resources(self, floor: str = "F3") -> dict[str, Any]:
        """查询当前可用巡检机器人（在线+空闲+电量>=20%）及可用值班保安。"""
        res = query_available_resources(floor=floor)
        compact = {
            "robot_min_battery": res["robot_min_battery"],
            "available_robots": [
                {"resource_id": r["resource_id"], "name": r["name"], "floor": r["floor"], "battery": r["battery"]}
                for r in res["available_robots"]
            ],
            "available_guards": [
                {"resource_id": g["resource_id"], "name": g["name"], "floor": g["floor"]}
                for g in res["available_guards"]
            ],
            "unavailable_robots": [
                {"resource_id": r["resource_id"], "reason": r.get("ineligible_reason", "不可用")}
                for r in res["all_robots"]
                if not r["eligible"]
            ],
        }
        self._record("query_available_resources", {"floor": floor}, compact, rule_ids=["R04", "R05"])
        return compact

    def tool_dispatch_task(self, event_id: str, resource_id: str, task_type: str = "ROBOT_VERIFY", note: str = "") -> dict[str, Any]:
        """向指定可用机器人或保安派发任务，后端执行原子资源占锁与状态迁移。"""
        ev_id = event_id or self.event_id
        res = dispatch_task(ev_id, resource_id, task_type, note)
        self._record(
            "dispatch_task",
            {"event_id": ev_id, "resource_id": resource_id, "task_type": task_type, "note": note},
            res,
            success=bool(res.get("ok")),
            err=res.get("error", ""),
            rule_ids=[res["rule_id"]] if res.get("rule_id") else [],
            before_state=res.get("before_state", ""),
            after_state=res.get("after_state", ""),
        )
        return res

    def tool_mark_pending_dispatch(self, event_id: str, reason: str = "暂无可用机器人和保安") -> dict[str, Any]:
        """当机器人与保安均不可用时，按 R05 将事件置为 PENDING_DISPATCH 待处理并提醒值班负责人。"""
        ev_id = event_id or self.event_id
        res = mark_pending_dispatch(ev_id, reason)
        self._record(
            "mark_pending_dispatch",
            {"event_id": ev_id, "reason": reason},
            res,
            success=bool(res.get("ok")),
            rule_ids=["R05"],
            before_state=res.get("before_state", ""),
            after_state=res.get("after_state", ""),
        )
        return res


def _run_deterministic_fallback(session: PatrolAgentSession, user_prompt: str, fallback_reason: str) -> dict[str, Any]:
    """当未配置 Gemini Key 或调用超时时，按同一套确定性工具链路执行，保证演示永不卡死并如实标注引擎模式。"""
    pair = session.tool_get_latest_pair()
    if not pair.get("ok"):
        return {
            "trace_id": session.trace_id,
            "engine_used": "rule_fallback",
            "fallback_reason": fallback_reason,
            "reply": f"巡检失败：{pair.get('error')}",
            "event_id": "",
            "steps": session.steps,
        }

    det = session.tool_detect_rgb_x(pair["zone_id"])
    rule = session.tool_check_event_rules()

    if not rule["should_trigger_event"] and not rule.get("duplicate_event_id"):
        reply = f"【规则兜底模式】已完成巡检（{pair['title']}）。{rule['reason']}，未创建异常工单。"
        return {
            "trace_id": session.trace_id,
            "engine_used": "rule_fallback",
            "fallback_reason": fallback_reason,
            "reply": reply,
            "event_id": "",
            "steps": session.steps,
        }

    ev = session.tool_create_or_append_event(summary=rule["reason"])
    if ev["action"] == "appended":
        reply = f"【规则兜底模式】触发 R03 去重规则：已关联未关闭事件 {ev['event_id']} 并追加新证据，未重复派单。"
        return {
            "trace_id": session.trace_id,
            "engine_used": "rule_fallback",
            "fallback_reason": fallback_reason,
            "reply": reply,
            "event_id": ev["event_id"],
            "steps": session.steps,
        }

    # 如果 R01/R06 触发证据不足，仍尝试查资源或保留 PENDING_EVIDENCE
    if ev["status"] == "PENDING_EVIDENCE":
        res_q = session.tool_query_resources(floor="F3")
        if res_q["available_robots"]:
            r0 = res_q["available_robots"][0]
            disp = session.tool_dispatch_task(ev["event_id"], r0["resource_id"], "ROBOT_VERIFY", "R01/R06 模态缺失或边界模糊，派机器人近景补证")
            reply = f"【规则兜底模式】触发 {','.join(ev['rule_ids'])}：{rule['reason']}。已创建事件 {ev['event_id']} 并按 R04 派机器人 {r0['resource_id']} 前往补证（禁止自动结案）。"
        elif res_q["available_guards"]:
            g0 = res_q["available_guards"][0]
            disp = session.tool_dispatch_task(ev["event_id"], g0["resource_id"], "MANUAL_REVIEW", "R01/R06 证据不足且无可用机器人，转保安现场复核")
            reply = f"【规则兜底模式】触发 {','.join(ev['rule_ids'])}，且无可用机器人，已按 R05 转派保安 {g0['name']}({g0['resource_id']}) 现场人工复核。"
        else:
            session.tool_mark_pending_dispatch(ev["event_id"], "证据不足且暂无可用机器人/保安")
            reply = f"【规则兜底模式】事件 {ev['event_id']} 证据不足且无可用资源，已挂起等待值班负责人处理。"
        return {
            "trace_id": session.trace_id,
            "engine_used": "rule_fallback",
            "fallback_reason": fallback_reason,
            "reply": reply,
            "event_id": ev["event_id"],
            "steps": session.steps,
        }

    # 正常 PENDING_REVIEW -> 查资源 -> R04 优先机器人，否则 R05 保安，否则待处理
    res_q = session.tool_query_resources(floor="F3")
    if res_q["available_robots"]:
        r0 = res_q["available_robots"][0]
        session.tool_dispatch_task(ev["event_id"], r0["resource_id"], "ROBOT_VERIFY", "夜间限制区检测到行人，前往点位近景补拍复核")
        reply = f"【规则兜底模式】触发 {','.join(ev['rule_ids'])}，已创建事件 {ev['event_id']}，按 R04 派发机器人 {r0['resource_id']}（电量{r0['battery']}%）复核，后续需授权保安核实结案。"
    elif res_q["available_guards"]:
        g0 = res_q["available_guards"][0]
        unavail = ", ".join(f"{u['resource_id']}({u['reason']})" for u in res_q["unavailable_robots"])
        session.tool_dispatch_task(ev["event_id"], g0["resource_id"], "GUARD_HANDLE", f"机器人不可用({unavail})，按R05改派保安")
        reply = f"【规则兜底模式】机器人不可用（{unavail}），已按 R05 自动改派空闲保安 {g0['name']}({g0['resource_id']}) 现场核实事件 {ev['event_id']}。"
    else:
        session.tool_mark_pending_dispatch(ev["event_id"], "机器人和保安均不可用，等待人工接管")
        reply = f"【规则兜底模式】事件 {ev['event_id']} 已建单，但机器人和保安均不可用，已置为 PENDING_DISPATCH 并提醒值班负责人。"

    return {
        "trace_id": session.trace_id,
        "engine_used": "rule_fallback",
        "fallback_reason": fallback_reason,
        "reply": reply,
        "event_id": ev["event_id"],
        "steps": session.steps,
    }


def run_patrol_agent(
    user_prompt: str = "请检查 F3-R02 实验室最新室内双模态画面，并严格按照夜间巡检规则完成研判与资源调度。",
    sample_id: str | None = None,
    camera_id_override: str | None = None,
    sim_time_override: str | None = None,
    requested_inference_mode: str | None = None,
    uploaded_rgb: str | None = None,
    uploaded_aux: str | None = None,
    zone_id_override: str | None = None,
    provider_override: str | None = None,
    api_key_override: str | None = None,
    model_override: str | None = None,
) -> dict[str, Any]:
    """
    统一巡检调度入口：
    - 优先使用 Google Gemini (google-genai SDK) 原生自动 Function Calling 编排工具
    - 若未填 API Key、显式指定 rule_fallback 或网络异常，自动给出清晰原因并安全降级
    """
    trace_id = f"TRC-{uuid.uuid4().hex[:8].upper()}"
    session = PatrolAgentSession(
        trace_id=trace_id,
        sample_id=sample_id,
        camera_id_override=camera_id_override,
        sim_time_override=sim_time_override,
        requested_inference_mode=requested_inference_mode,
        uploaded_rgb=uploaded_rgb,
        uploaded_aux=uploaded_aux,
        zone_id_override=zone_id_override,
    )

    provider = (provider_override or AGENT_PROVIDER).lower()
    api_key = (api_key_override or GEMINI_API_KEY).strip()
    model_name = (model_override or GEMINI_MODEL).strip()

    if provider != "gemini":
        return _run_deterministic_fallback(session, user_prompt, "用户显式选择了规则兜底引擎")

    if not api_key:
        return _run_deterministic_fallback(session, user_prompt, "未配置 GEMINI_API_KEY（可在页面或 .env 中填入后启用 Gemini 原生工具调用）")

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        rules_text = RULES_MD_PATH.read_text(encoding="utf-8") if RULES_MD_PATH.exists() else ""

        tools = [
            session.tool_get_latest_pair,
            session.tool_detect_rgb_x,
            session.tool_check_event_rules,
            session.tool_create_or_append_event,
            session.tool_query_resources,
            session.tool_dispatch_task,
            session.tool_mark_pending_dispatch,
        ]

        full_prompt = (
            f"用户指令：{user_prompt}\n"
            f"当前指定样例ID：{sample_id or '自动选择'}\n"
            f"请务必通过工具完成检查、规则判定与必要派单，最后给出结构化汇报。"
        )

        response = client.models.generate_content(
            model=model_name,
            contents=full_prompt,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT + "\n\n【业务规则手册参考】\n" + rules_text,
                tools=tools,
                temperature=0.1,
            ),
        )
        reply_text = (response.text or "").strip() or "Gemini 已完成工具调用，请查看工具执行轨迹与工单状态。"
        return {
            "trace_id": trace_id,
            "engine_used": f"gemini:{model_name}",
            "fallback_reason": "",
            "reply": reply_text,
            "event_id": session.event_id,
            "steps": session.steps,
        }
    except Exception as exc:
        err_str = f"Gemini 调用失败({type(exc).__name__}: {exc})"
        log_tool_call(
            trace_id=trace_id,
            actor="agent",
            tool_name="gemini_orchestrator",
            input_summary={"model": model_name, "prompt": user_prompt[:200]},
            output_summary={"fallback": True},
            event_id=session.event_id,
            success=False,
            error_msg=err_str,
        )
        # 若 Gemini 在半途失败尚未执行完，重新创建干净兜底或返回失败信息
        if not session.steps:
            return _run_deterministic_fallback(session, user_prompt, err_str)
        return {
            "trace_id": trace_id,
            "engine_used": f"gemini:{model_name}(partial_error)",
            "fallback_reason": err_str,
            "reply": f"Gemini 工具调用中途异常：{err_str}",
            "event_id": session.event_id,
            "steps": session.steps,
        }
