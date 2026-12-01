from datetime import datetime
from typing import Any
import json
import uuid

from app.config import load_rules
from app.db import get_conn, now_iso, row_to_dict


VALID_TRANSITIONS: dict[str, set[str]] = {
    "PENDING_REVIEW": {"VERIFYING", "PENDING_DISPATCH", "PENDING_EVIDENCE"},
    "PENDING_DISPATCH": {"VERIFYING", "PENDING_EVIDENCE"},
    "PENDING_EVIDENCE": {"VERIFYING", "PENDING_CLOSE"},
    "VERIFYING": {"PENDING_CLOSE", "PENDING_DISPATCH", "PENDING_EVIDENCE"},
    "PENDING_CLOSE": {"CLOSED", "VERIFYING"},
    "CLOSED": set(),
}


def log_tool_call(
    trace_id: str,
    actor: str,
    tool_name: str,
    input_summary: Any,
    output_summary: Any,
    event_id: str = "",
    success: bool = True,
    error_msg: str = "",
    rule_ids: list[str] | None = None,
    before_state: str = "",
    after_state: str = "",
) -> None:
    in_str = input_summary if isinstance(input_summary, str) else json.dumps(input_summary, ensure_ascii=False)[:800]
    out_str = output_summary if isinstance(output_summary, str) else json.dumps(output_summary, ensure_ascii=False)[:1000]
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO tool_logs(
                trace_id, event_id, actor, tool_name, input_summary, output_summary,
                success, error_msg, rule_ids_json, before_state, after_state, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                trace_id,
                event_id,
                actor,
                tool_name,
                in_str,
                out_str,
                1 if success else 0,
                error_msg,
                json.dumps(rule_ids or [], ensure_ascii=False),
                before_state,
                after_state,
                now_iso(),
            ),
        )


def is_in_night_window(sim_time_str: str) -> bool:
    rules = load_rules()
    start_h = int(rules["night_window"]["start_hour"])
    end_h = int(rules["night_window"]["end_hour"])
    try:
        dt = datetime.strptime(sim_time_str, "%Y-%m-%d %H:%M:%S")
        h = dt.hour
    except Exception:
        h = datetime.now().hour
    if start_h > end_h:
        return h >= start_h or h < end_h
    return start_h <= h < end_h


def check_event_rules(
    camera_id: str,
    zone_id: str,
    sim_time: str,
    detection_result: dict[str, Any],
) -> dict[str, Any]:
    """
    确定性规则引擎：执行 R01 / R02 / R03 / R06 校验，绝不交由 LLM 口算。
    """
    rules = load_rules()
    triggered_rules: list[str] = []
    quality = detection_result["quality_gate"]
    in_night = is_in_night_window(sim_time)
    person_in_zone = bool(detection_result.get("person_in_zone"))
    boundary_ambiguous = bool(detection_result.get("boundary_ambiguous"))

    # R01 检查
    if not quality["complete"]:
        triggered_rules.extend(["R01", "R06"])
        return {
            "should_trigger_event": True,
            "recommended_initial_status": "PENDING_EVIDENCE",
            "reason": f"R01/R06触发：{'; '.join(quality['issues'])}，需补证或转人工复核，禁止自动结案",
            "in_night_window": in_night,
            "duplicate_event_id": "",
            "rule_ids": triggered_rules,
            "evidence_complete": False,
        }

    triggered_rules.append("R01")

    # R02 检查（夜间时段 + 区域内行人）
    if not in_night:
        return {
            "should_trigger_event": False,
            "recommended_initial_status": "LOG_ONLY",
            "reason": f"R02未触发：当前演示时间 {sim_time} 不在夜间限制时段内，仅记录巡检日志",
            "in_night_window": False,
            "duplicate_event_id": "",
            "rule_ids": ["R01", "R02"],
            "evidence_complete": True,
        }

    if not person_in_zone and not boundary_ambiguous:
        return {
            "should_trigger_event": False,
            "recommended_initial_status": "LOG_ONLY",
            "reason": "R02未触发：未检测到行人进入限制区域内，仅记录正常巡检",
            "in_night_window": True,
            "duplicate_event_id": "",
            "rule_ids": ["R01", "R02"],
            "evidence_complete": True,
        }

    triggered_rules.append("R02")

    # R03 重复事件去重（同摄像头、同区域、未关闭、时间窗内）
    dedup_sec = int(rules.get("dedup_window_seconds", 300))
    dup_event_id = ""
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT event_id, created_at, status FROM events
            WHERE camera_id = ? AND zone_id = ? AND status != 'CLOSED'
            ORDER BY created_at DESC LIMIT 1
            """,
            (camera_id, zone_id),
        ).fetchall()
        if rows:
            prev = rows[0]
            try:
                prev_dt = datetime.strptime(prev["created_at"], "%Y-%m-%d %H:%M:%S")
                if (datetime.now() - prev_dt).total_seconds() <= dedup_sec:
                    dup_event_id = prev["event_id"]
            except Exception:
                dup_event_id = prev["event_id"]

    if dup_event_id:
        triggered_rules.append("R03")
        return {
            "should_trigger_event": False,
            "recommended_initial_status": "APPEND_DUPLICATE",
            "reason": f"R03触发：时间窗({dedup_sec}s)内存在未关闭事件 {dup_event_id}，应追加证据而避免重复派单",
            "in_night_window": True,
            "duplicate_event_id": dup_event_id,
            "rule_ids": triggered_rules,
            "evidence_complete": not boundary_ambiguous,
        }

    if boundary_ambiguous:
        triggered_rules.append("R06")
        return {
            "should_trigger_event": True,
            "recommended_initial_status": "PENDING_EVIDENCE",
            "reason": "R02+R06触发：行人位于限制区边界模糊容差带内，需机器人近景补拍或保安复核",
            "in_night_window": True,
            "duplicate_event_id": "",
            "rule_ids": triggered_rules,
            "evidence_complete": False,
        }

    return {
        "should_trigger_event": True,
        "recommended_initial_status": "PENDING_REVIEW",
        "reason": "R02触发：夜间限制时段内检测到行人进入限制区域，创建待复核事件（注意：不等同于认定违规）",
        "in_night_window": True,
        "duplicate_event_id": "",
        "rule_ids": triggered_rules,
        "evidence_complete": True,
    }


def create_or_append_event(
    camera_id: str,
    zone_id: str,
    sim_time: str,
    inference_mode: str,
    data_mode: str,
    rule_check: dict[str, Any],
    evidence_item: dict[str, Any],
    summary: str = "",
) -> dict[str, Any]:
    rules = load_rules()
    floor = rules["zones"].get(zone_id, {}).get("floor", "F3")
    ts = now_iso()

    # R03 重复事件追加
    if rule_check.get("duplicate_event_id"):
        ev_id = rule_check["duplicate_event_id"]
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM events WHERE event_id = ?", (ev_id,)).fetchone()
            ev = row_to_dict(row)
            ev_list = ev["evidence"]
            ev_list.append(evidence_item)
            merged_rules = sorted(list(set(ev["rule_ids"] + rule_check["rule_ids"])))
            conn.execute(
                "UPDATE events SET evidence_json = ?, rule_ids_json = ?, updated_at = ? WHERE event_id = ?",
                (json.dumps(ev_list, ensure_ascii=False), json.dumps(merged_rules, ensure_ascii=False), ts, ev_id),
            )
        return {"action": "appended", "event_id": ev_id, "status": ev["status"], "rule_ids": merged_rules}

    ev_id = f"EVT-{datetime.now().strftime('%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
    init_status = rule_check.get("recommended_initial_status", "PENDING_REVIEW")
    if init_status not in VALID_TRANSITIONS:
        init_status = "PENDING_REVIEW"

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO events(
                event_id, camera_id, zone_id, floor, trigger_time, sim_time, status,
                inference_mode, data_mode, rule_ids_json, summary, evidence_json,
                evidence_complete, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ev_id,
                camera_id,
                zone_id,
                floor,
                ts,
                sim_time,
                init_status,
                inference_mode,
                data_mode,
                json.dumps(rule_check.get("rule_ids", []), ensure_ascii=False),
                summary or rule_check.get("reason", ""),
                json.dumps([evidence_item], ensure_ascii=False),
                1 if rule_check.get("evidence_complete", True) else 0,
                ts,
                ts,
            ),
        )
    return {"action": "created", "event_id": ev_id, "status": init_status, "rule_ids": rule_check.get("rule_ids", [])}


def query_available_resources(floor: str | None = None) -> dict[str, Any]:
    rules = load_rules()
    min_bat = int(rules.get("robot_min_battery", 20))
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM resources WHERE resource_type IN ('robot', 'guard') ORDER BY resource_id").fetchall()
    robots = []
    guards = []
    for r in rows:
        d = row_to_dict(r)
        if d["resource_type"] == "robot":
            d["eligible"] = bool(d["online"] == 1 and d["status"] == "IDLE" and (d["battery"] or 0) >= min_bat)
            if not d["eligible"]:
                if d["online"] != 1:
                    d["ineligible_reason"] = "离线"
                elif d["status"] != "IDLE":
                    d["ineligible_reason"] = f"状态为{d['status']}"
                elif (d["battery"] or 0) < min_bat:
                    d["ineligible_reason"] = f"电量不足({d['battery']}% < {min_bat}%)"
            robots.append(d)
        else:
            d["eligible"] = bool(d["online"] == 1 and d["status"] == "IDLE")
            guards.append(d)

    # 优先同楼层排序
    if floor:
        robots.sort(key=lambda x: (not x["eligible"], x["floor"] != floor, -x["battery"]))
        guards.sort(key=lambda x: (not x["eligible"], x["floor"] != floor))

    return {
        "robot_min_battery": min_bat,
        "available_robots": [x for x in robots if x["eligible"]],
        "available_guards": [x for x in guards if x["eligible"]],
        "all_robots": robots,
        "all_guards": guards,
    }


def dispatch_task(event_id: str, resource_id: str, task_type: str, note: str = "") -> dict[str, Any]:
    """
    R04/R05 原子事务派单：
    - 校验资源在线、空闲及机器人电量 >= 20%
    - 防止对同一事件重复派发同类型活跃任务
    """
    rules = load_rules()
    min_bat = int(rules.get("robot_min_battery", 20))
    ts = now_iso()

    with get_conn() as conn:
        ev = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (event_id,)).fetchone())
        if not ev:
            return {"ok": False, "error": f"事件 {event_id} 不存在"}
        if ev["status"] == "CLOSED":
            return {"ok": False, "error": f"事件 {event_id} 已关闭，无法派单"}

        # 幂等检查：是否已有进行中的同类任务
        dup_task = conn.execute(
            "SELECT task_id, assignee_id FROM tasks WHERE event_id = ? AND task_type = ? AND status IN ('ASSIGNED', 'IN_PROGRESS')",
            (event_id, task_type),
        ).fetchone()
        if dup_task:
            return {
                "ok": True,
                "idempotent": True,
                "task_id": dup_task["task_id"],
                "assignee_id": dup_task["assignee_id"],
                "message": "已存在进行中的同类任务，跳过重复派单",
            }

        res = row_to_dict(conn.execute("SELECT * FROM resources WHERE resource_id = ?", (resource_id,)).fetchone())
        if not res:
            return {"ok": False, "error": f"资源 {resource_id} 不存在"}
        if res["online"] != 1:
            return {"ok": False, "error": f"资源 {resource_id} 已离线，禁止派单"}
        if res["status"] != "IDLE":
            return {"ok": False, "error": f"资源 {resource_id} 当前状态为 {res['status']}，不可占用"}
        if res["resource_type"] == "robot" and (res["battery"] or 0) < min_bat:
            return {"ok": False, "error": f"机器人 {resource_id} 电量 {res['battery']}% 低于阈值 {min_bat}%，禁止派单"}

        zone_cfg = rules["zones"].get(ev["zone_id"], {})
        waypoint = zone_cfg.get("robot_waypoint", ev["zone_id"])
        task_id = f"TSK-{datetime.now().strftime('%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"

        before_state = ev["status"]
        after_state = "VERIFYING"
        rule_id = "R04" if res["resource_type"] == "robot" else "R05"
        merged_rules = sorted(list(set(ev["rule_ids"] + [rule_id])))

        conn.execute(
            """
            INSERT INTO tasks(task_id, event_id, task_type, assignee_id, assignee_name, target_waypoint, status, note, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'ASSIGNED', ?, ?, ?)
            """,
            (task_id, event_id, task_type, resource_id, res["name"], waypoint, note, ts, ts),
        )
        conn.execute(
            "UPDATE resources SET status = 'BUSY', location = ?, updated_at = ? WHERE resource_id = ?",
            (f"前往{waypoint}" if res["resource_type"] == "robot" else f"处置{ev['zone_id']}", ts, resource_id),
        )
        conn.execute(
            "UPDATE events SET status = ?, rule_ids_json = ?, guard_id = ?, updated_at = ? WHERE event_id = ?",
            (
                after_state,
                json.dumps(merged_rules, ensure_ascii=False),
                resource_id if res["resource_type"] == "guard" else ev["guard_id"],
                ts,
                event_id,
            ),
        )
        return {
            "ok": True,
            "task_id": task_id,
            "event_id": event_id,
            "assignee_id": resource_id,
            "assignee_name": res["name"],
            "task_type": task_type,
            "waypoint": waypoint,
            "rule_id": rule_id,
            "before_state": before_state,
            "after_state": after_state,
        }


def mark_pending_dispatch(event_id: str, reason: str) -> dict[str, Any]:
    ts = now_iso()
    with get_conn() as conn:
        ev = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (event_id,)).fetchone())
        if not ev:
            return {"ok": False, "error": "事件不存在"}
        before_state = ev["status"]
        merged_rules = sorted(list(set(ev["rule_ids"] + ["R05"])))
        conn.execute(
            "UPDATE events SET status = 'PENDING_DISPATCH', rule_ids_json = ?, summary = ?, updated_at = ? WHERE event_id = ?",
            (json.dumps(merged_rules, ensure_ascii=False), f"{ev['summary']} | {reason}", ts, event_id),
        )
    return {"ok": True, "event_id": event_id, "before_state": before_state, "after_state": "PENDING_DISPATCH", "reason": reason}


def robot_submit_evidence(event_id: str, robot_id: str, note: str, extra_metrics: dict[str, Any] | None = None) -> dict[str, Any]:
    """机器人到达点位补拍近景证据，释放机器人，事件保持待保安核实。"""
    ts = now_iso()
    with get_conn() as conn:
        ev = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (event_id,)).fetchone())
        if not ev:
            return {"ok": False, "error": "事件不存在"}
        ev_list = ev["evidence"]
        ev_list.append(
            {
                "source": f"robot:{robot_id}",
                "timestamp": ts,
                "note": note,
                "metrics": extra_metrics or {"close_range_confirmed": True, "thermal_peak_c": 36.8},
            }
        )
        conn.execute(
            """
            UPDATE tasks SET status = 'COMPLETED', note = ?, updated_at = ?
            WHERE event_id = ? AND assignee_id = ? AND status IN ('ASSIGNED', 'IN_PROGRESS')
            """,
            (note, ts, event_id, robot_id),
        )
        conn.execute(
            "UPDATE resources SET status = 'IDLE', location = '待命巡检站', updated_at = ? WHERE resource_id = ?",
            (ts, robot_id),
        )
        conn.execute(
            "UPDATE events SET evidence_json = ?, evidence_complete = 1, updated_at = ? WHERE event_id = ?",
            (json.dumps(ev_list, ensure_ascii=False), ts, event_id),
        )
    return {"ok": True, "event_id": event_id, "robot_id": robot_id, "robot_released": True, "evidence_count": len(ev_list)}


def authenticate_user(token: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE token = ?", (token,)).fetchone()
    return dict(row) if row else None


def submit_guard_result(event_id: str, token: str, action: str, comment: str = "") -> dict[str, Any]:
    """
    保安手机端操作：accept | reject | submit_result
    """
    user = authenticate_user(token)
    if not user or user["role"] != "guard":
        return {"ok": False, "rule_id": "R07", "error": "后端鉴权拦截(R07)：当前账号非授权值班保安，禁止提交现场处置"}

    ts = now_iso()
    with get_conn() as conn:
        ev = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (event_id,)).fetchone())
        if not ev:
            return {"ok": False, "error": "事件不存在"}

        if action == "accept":
            before_state = ev["status"]
            conn.execute(
                "UPDATE events SET status = 'VERIFYING', guard_id = ?, updated_at = ? WHERE event_id = ?",
                (user["user_id"], ts, event_id),
            )
            conn.execute(
                "UPDATE resources SET status = 'BUSY', location = ?, updated_at = ? WHERE resource_id = ?",
                (f"现场核实:{ev['zone_id']}", ts, user["user_id"]),
            )
            return {"ok": True, "action": "accept", "guard": user["name"], "before_state": before_state, "after_state": "VERIFYING"}

        if action == "reject":
            conn.execute(
                "UPDATE tasks SET status = 'REJECTED', reject_reason = ?, updated_at = ? WHERE event_id = ? AND assignee_id = ? AND status IN ('ASSIGNED','IN_PROGRESS')",
                (comment or "保安拒单", ts, event_id, user["user_id"]),
            )
            conn.execute("UPDATE resources SET status = 'IDLE', updated_at = ? WHERE resource_id = ?", (ts, user["user_id"]))
            conn.execute("UPDATE events SET status = 'PENDING_DISPATCH', updated_at = ? WHERE event_id = ?", (ts, event_id))
            return {"ok": True, "action": "reject", "guard": user["name"], "after_state": "PENDING_DISPATCH", "reason": comment or "保安拒单"}

        if action == "submit_result":
            if not comment or len(comment.strip()) < 2:
                return {"ok": False, "rule_id": "R07", "error": "R07拦截：必须填写清晰的现场核实意见后才可提交待关闭"}
            before_state = ev["status"]
            conn.execute(
                "UPDATE events SET status = 'PENDING_CLOSE', guard_id = ?, guard_comment = ?, evidence_complete = 1, updated_at = ? WHERE event_id = ?",
                (user["user_id"], comment.strip(), ts, event_id),
            )
            conn.execute(
                "UPDATE tasks SET status = 'COMPLETED', note = ?, updated_at = ? WHERE event_id = ? AND assignee_id = ? AND status IN ('ASSIGNED','IN_PROGRESS')",
                (comment.strip(), ts, event_id, user["user_id"]),
            )
            return {
                "ok": True,
                "action": "submit_result",
                "guard": user["name"],
                "before_state": before_state,
                "after_state": "PENDING_CLOSE",
                "comment": comment.strip(),
            }

    return {"ok": False, "error": f"不支持的操作类型: {action}"}


def close_event(event_id: str, token: str) -> dict[str, Any]:
    """
    R06 + R07 严格后端结案守卫：
    1) 必须为服务端校验通过的授权保安
    2) 证据完整标记必须为 1
    3) 事件必须已处于 PENDING_CLOSE 且存在非空处理意见
    """
    user = authenticate_user(token)
    if not user or user["role"] != "guard":
        return {"ok": False, "rule_id": "R07", "error": "R07安全拦截：未授权操作者禁止关闭事件，原状态已保留"}

    ts = now_iso()
    with get_conn() as conn:
        ev = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (event_id,)).fetchone())
        if not ev:
            return {"ok": False, "error": "事件不存在"}
        if ev["evidence_complete"] != 1:
            return {"ok": False, "rule_id": "R06", "error": "R06安全拦截：当前事件证据不足/模态缺失，禁止关闭"}
        if ev["status"] != "PENDING_CLOSE":
            return {
                "ok": False,
                "rule_id": "R07",
                "error": f"R07状态机拦截：当前状态为 {ev['status']}，必须先由保安提交核实结果进入 PENDING_CLOSE 才允许关闭",
            }
        if not ev.get("guard_comment", "").strip():
            return {"ok": False, "rule_id": "R07", "error": "R07安全拦截：缺少保安现场处理意见，禁止关闭"}

        merged_rules = sorted(list(set(ev["rule_ids"] + ["R07"])))
        conn.execute(
            """
            UPDATE events SET status = 'CLOSED', closed_by = ?, closed_at = ?, rule_ids_json = ?, updated_at = ?
            WHERE event_id = ?
            """,
            (user["name"], ts, json.dumps(merged_rules, ensure_ascii=False), ts, event_id),
        )
        # 释放该保安资源
        conn.execute(
            "UPDATE resources SET status = 'IDLE', location = ?, updated_at = ? WHERE resource_id = ?",
            (f"{ev['floor']}-值班点", ts, user["user_id"]),
        )
    return {
        "ok": True,
        "event_id": event_id,
        "before_state": "PENDING_CLOSE",
        "after_state": "CLOSED",
        "closed_by": user["name"],
        "closed_at": ts,
    }
