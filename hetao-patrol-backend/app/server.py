from pathlib import Path
from typing import Any
import asyncio
import json
import mimetypes
import shutil
import socket
import uuid

# 确保 Windows 注册表异常时跨机浏览器也能准确加载 ES Module 与 GLB 模型
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("image/png", ".png")
mimetypes.add_type("image/svg+xml", ".svg")

from fastapi import FastAPI, File, Form, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.agent import run_patrol_agent
from app.config import (
    AGENT_PROVIDER,
    BASE_DIR,
    DATA_DIR,
    EVIDENCE_DIR,
    GEMINI_API_KEY,
    GEMINI_MODEL,
    INFERENCE_MODE,
    load_rules,
    save_rules,
)
from app.db import get_conn, init_db, now_iso, row_to_dict
from app.engine import (
    close_event,
    dispatch_task,
    log_tool_call,
    query_available_resources,
    robot_submit_evidence,
    submit_guard_result,
)
from app.video_engine import CUSTOM_VIDEO_DIR, DEMO_VIDEO_DIR, LOCAL_LLVIP_DIR, video_hub
from app.vision import check_acsr_runtime, discover_indoor_samples, run_multimodal_detection

app = FastAPI(
    title="深圳河套学院 · 人机摄协同巡检 Agent 后端服务",
    version="1.2.0",
    description="对齐大屏前端全部交互节点，支持动态演示视频切换、ACSR 推理挂载、Gemini Tool Calling 与局域网实时协同",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _lan_cache_headers(request, call_next):
    resp = await call_next(request)
    p = request.url.path
    if p in ("/", "/light") or p.startswith(("/js/", "/css/")):
        resp.headers["Cache-Control"] = "no-cache, must-revalidate"
    elif p.endswith(".glb") or p.startswith("/vendor/"):
        resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp

init_db(reset=False)

STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

# 定位前端大屏目录（优先同仓 ../webapp，兼容旧目录结构 ../hetau-smart-campus-inspection/webapp）
_CANDIDATE_WEBAPP = BASE_DIR.parent / "webapp"
FRONTEND_WEBAPP_DIR = _CANDIDATE_WEBAPP if _CANDIDATE_WEBAPP.exists() else (BASE_DIR.parent / "hetau-smart-campus-inspection" / "webapp")

app.mount("/media/evidence", StaticFiles(directory=str(EVIDENCE_DIR)), name="evidence")
app.mount("/media/demo_videos", StaticFiles(directory=str(DEMO_VIDEO_DIR)), name="demo_videos")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
if FRONTEND_WEBAPP_DIR.exists():
    for sub in ("css", "js", "assets", "vendor", "preview"):
        sub_dir = FRONTEND_WEBAPP_DIR / sub
        if sub_dir.exists():
            app.mount(f"/{sub}", StaticFiles(directory=str(sub_dir)), name=f"fe_{sub}")


# ===== WebSocket 局域网实时广播管理器 =====
class MonitorWSManager:
    def __init__(self):
        self.clients: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.clients.append(ws)

    def disconnect(self, ws: WebSocket):
        if ws in self.clients:
            self.clients.remove(ws)

    async def broadcast(self, payload: dict[str, Any]):
        dead = []
        msg = json.dumps(payload, ensure_ascii=False)
        for ws in list(self.clients):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


ws_manager = MonitorWSManager()


def _fire_broadcast(reason: str):
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(ws_manager.broadcast({"type": "state_updated", "reason": reason, "time": now_iso()}))
    except RuntimeError:
        pass


def _ok(data: Any, message: str = "success") -> dict[str, Any]:
    return {"code": 0, "message": message, "data": data}


def _err(message: str, code: int = 400, data: Any = None) -> dict[str, Any]:
    return {"code": code, "message": message, "data": data}


def _get_lan_ip() -> str:
    try:
        hostname = socket.gethostname()
        ips = socket.gethostbyname_ex(hostname)[2]
        # 优先选择非 VPN(10.1.217.*) 和非代理(198.18.*) 的真实局域网 WLAN 地址
        for ip in ips:
            if ip.startswith(("192.168.", "10.200.", "172.")) and not ip.startswith(("198.18.", "10.1.217.")):
                return ip
        for ip in ips:
            if ip.startswith("10.") and not ip.startswith(("198.18.", "10.1.217.")):
                return ip
        for ip in ips:
            if not ip.startswith(("127.", "169.254.", "198.18.")):
                return ip
        return "127.0.0.1"
    except Exception:
        return "127.0.0.1"


# ===== 页面入口：/ 为炫酷大屏前端，/debug 为后端调试台，/guard 为手机保安端 =====
@app.get("/")
def serve_dashboard():
    if (FRONTEND_WEBAPP_DIR / "index.html").exists():
        return FileResponse(str(FRONTEND_WEBAPP_DIR / "index.html"))
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/light")
def serve_dashboard_light():
    idx = FRONTEND_WEBAPP_DIR / "index.html"
    if idx.exists():
        html = idx.read_text(encoding="utf-8").replace(
            '<html lang="zh-CN">', '<html lang="zh-CN" data-theme="light">', 1
        )
        return HTMLResponse(content=html)
    return RedirectResponse(url="/?theme=light")


@app.get("/debug")
def serve_debug():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/guard")
def serve_guard():
    return FileResponse(str(STATIC_DIR / "guard.html"))


@app.get("/architecture")
def serve_architecture():
    return FileResponse(str(STATIC_DIR / "architecture.html"))


@app.websocket("/ws/monitor")
async def ws_monitor(ws: WebSocket):
    await ws_manager.connect(ws)
    try:
        await ws.send_text(json.dumps({"type": "connected", "lan_ip": _get_lan_ip(), "time": now_iso()}, ensure_ascii=False))
        while True:
            _ = await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
    except Exception:
        ws_manager.disconnect(ws)


# ===== 动态多模态演示视频流 & 视频源切换接口 =====
@app.get("/api/video/sources")
def api_video_sources():
    return _ok(
        {
            "sources": video_hub.list_sources(),
            "camera_bindings": {
                cam: video_hub.get_camera_binding(cam)
                for cam in ("C01-F1-大厅", "C08-F3-走廊", "C12-F3-R02", "C18-F4-实验区")
            },
        }
    )


@app.get("/api/video/stream/{camera_id}")
def api_video_stream(camera_id: str, mode: str | None = None, source_id: str | None = None):
    return StreamingResponse(
        video_hub.generate_mjpeg(camera_id=camera_id, mode_override=mode, source_override=source_id),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.get("/api/video/frame/{camera_id}")
def api_video_frame(camera_id: str, mode: str | None = None, source_id: str | None = None):
    jpg = video_hub.render_single_jpeg(camera_id=camera_id, mode_override=mode, source_override=source_id)
    return Response(
        content=jpg,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
    )


class CameraSourceReq(BaseModel):
    source_id: str


@app.post("/api/cameras/{camera_id}/source")
async def api_set_camera_source(camera_id: str, req: CameraSourceReq):
    res = video_hub.set_camera_source(camera_id, req.source_id)
    if not res.get("ok"):
        return _err(res.get("error", "切换视频源失败"))
    log_tool_call(
        trace_id=f"VID-{uuid.uuid4().hex[:6].upper()}",
        actor="system",
        tool_name="switch_demo_video",
        input_summary={"camera_id": camera_id, "source_id": req.source_id},
        output_summary={"title": res["source"]["title"], "modality": res["source"]["modality"]},
    )
    await ws_manager.broadcast({"type": "video_changed", "camera_id": camera_id, "source_id": req.source_id, "time": now_iso()})
    return _ok(res)


class CameraModeReq(BaseModel):
    mode: str


@app.post("/api/cameras/{camera_id}/mode")
async def api_set_camera_mode(camera_id: str, req: CameraModeReq):
    res = video_hub.set_camera_mode(camera_id, req.mode)
    await ws_manager.broadcast({"type": "video_mode_changed", "camera_id": camera_id, "mode": res["mode"], "time": now_iso()})
    return _ok(res)


@app.post("/api/cameras/{camera_id}/upload_video")
async def api_upload_camera_video(camera_id: str, video_file: UploadFile = File(...)):
    raw_name = Path(video_file.filename or "demo.mp4")
    ext = raw_name.suffix.lower() if raw_name.suffix.lower() in (".mp4", ".webm") else ".mp4"
    safe_name = f"upload_{uuid.uuid4().hex[:6]}_{raw_name.stem}{ext}"
    dest = CUSTOM_VIDEO_DIR / safe_name
    with open(dest, "wb") as f:
        shutil.copyfileobj(video_file.file, f)
    sid = f"custom_{dest.stem}"
    res = video_hub.set_camera_source(camera_id, sid)
    log_tool_call(
        trace_id=f"VID-{uuid.uuid4().hex[:6].upper()}",
        actor="system",
        tool_name="upload_demo_video",
        input_summary={"camera_id": camera_id, "filename": safe_name},
        output_summary={"source_id": sid},
    )
    await ws_manager.broadcast({"type": "video_changed", "camera_id": camera_id, "source_id": sid, "time": now_iso()})
    return _ok(res)


# ===== 前端契约标准视图构建器 =====
def _build_frontend_payload() -> dict[str, Any]:
    rules = load_rules()
    with get_conn() as conn:
        resources = [row_to_dict(r) for r in conn.execute("SELECT * FROM resources ORDER BY resource_type, resource_id").fetchall()]
        events = [row_to_dict(r) for r in conn.execute("SELECT * FROM events ORDER BY created_at DESC LIMIT 40").fetchall()]
        tasks = [row_to_dict(r) for r in conn.execute("SELECT * FROM tasks ORDER BY created_at DESC LIMIT 50").fetchall()]
        logs = [row_to_dict(r) for r in conn.execute("SELECT * FROM tool_logs ORDER BY log_id DESC LIMIT 60").fetchall()]

    # 1. 楼层 F6 -> F1 状态（与深圳河套学院 SLAI 空间口径对齐）
    floor_zones = {
        "F6": "科研协作区",
        "F5": "教研办公区",
        "F4": "交叉实验区",
        "F3": "教学研讨区",
        "F2": "公共学习区",
        "F1": "大厅与中庭",
    }
    floors = []
    for fid in ("F6", "F5", "F4", "F3", "F2", "F1"):
        fl_active = [e for e in events if e["floor"] == fid and e["status"] != "CLOSED"]
        state = "clear"
        state_text = "正常"
        progress = 100
        if any(e["status"] in ("PENDING_REVIEW", "VERIFYING", "PENDING_DISPATCH", "PENDING_EVIDENCE") for e in fl_active):
            state = "abnormal"
            state_text = "异常"
            progress = 78
        elif any(e["status"] == "PENDING_CLOSE" for e in fl_active):
            state = "warning"
            state_text = "预警"
            progress = 85
        floors.append(
            {
                "id": fid,
                "src": f"F0{fid[1]}",
                "zone": floor_zones.get(fid, ""),
                "state": state,
                "stateText": state_text,
                "progress": progress,
                "alerts": len(fl_active),
            }
        )

    # 2. 巡检人员映射
    avatar_map = {"G-01": "assets/img/avatar1.png", "G-02": "assets/img/avatar2.png", "G-03": "assets/img/avatar3.png"}
    role_map = {"G-01": "巡检组长", "G-02": "巡检员", "G-03": "巡检员"}
    personnel = []
    for r in resources:
        if r["resource_type"] != "guard":
            continue
        busy = r["status"] == "BUSY"
        personnel.append(
            {
                "id": r["resource_id"],
                "name": r["name"],
                "role": role_map.get(r["resource_id"], "值班保安"),
                "floor": r["floor"],
                "floorSrc": f"F0{r['floor'][1]}" if len(r["floor"]) == 2 else "F03",
                "state": "巡检中" if busy else ("离线" if not r["online"] else "待命空闲"),
                "progress": 78 if busy else 100,
                "avatar": avatar_map.get(r["resource_id"], "assets/img/avatar1.png"),
                "shift": "22:00 – 06:00",
                "phone": f"分机 880{r['resource_id'][-1]}",
                "since": f"更新于 {r['updated_at'][-8:]}",
                "lastCheck": r["updated_at"][-8:],
                "area": r["location"],
                "uploaded": 12,
                "found": sum(1 for e in events if e.get("guard_id") == r["resource_id"]),
                "route": [f"{r['floor']}走廊", r["location"]],
                "status": "online" if r["online"] else "offline",
                "online": bool(r["online"]),
                "busy": busy,
            }
        )

    # 3. 机器人映射
    robot_img_map = {"R-01": "assets/img/robot1.png", "R-02": "assets/img/robot2.png"}
    robots = []
    for r in resources:
        if r["resource_type"] != "robot":
            continue
        online = bool(r["online"])
        busy = r["status"] == "BUSY"
        bat = int(r["battery"] or 0)
        low_bat = bat < int(rules.get("robot_min_battery", 20))
        state_lbl = "离线" if not online else ("低电量不可派" if low_bat else ("复核执行中" if busy else "运行正常"))
        robots.append(
            {
                "id": r["resource_id"],
                "model": "智能巡检机器人",
                "floor": r["floor"],
                "floorSrc": f"F0{r['floor'][1]}" if len(r["floor"]) == 2 else "F03",
                "battery": bat,
                "task": r["location"],
                "patrolState": "离线" if not online else ("复核中" if busy else "待命"),
                "state": state_lbl,
                "online": online,
                "busy": busy,
                "img": robot_img_map.get(r["resource_id"], "assets/img/robot1.png"),
                "speed": "0.8 m/s" if online else "0.0 m/s",
                "lastReport": r["updated_at"][-8:],
                "taskId": next((t["task_id"] for t in tasks if t["assignee_id"] == r["resource_id"] and t["status"] in ("ASSIGNED", "IN_PROGRESS")), "待命"),
                "route": f"{r['floor']} 巡检站 → {r['location']}",
                "pose": {"x": 24.0 if r["resource_id"] == "R-01" else -28.0, "y": -12.0 if r["resource_id"] == "R-01" else 34.45, "floor": f"F0{r['floor'][1]}"},
            }
        )

    # 4. 4路动态摄像头映射（附带单帧高速快照与 MJPEG 动态视频流地址）
    cam_defs = [
        ("C01-F1-大厅", "F1", "一层大厅", "一层主入口内侧", False),
        ("C08-F3-走廊", "F3", "三层东侧走廊", "三层走廊吊顶", False),
        ("C12-F3-R02", "F3", "三层 F03-R02 实验室", "F03-R02 室内东南角", True),
        ("C18-F4-实验区", "F4", "四层实验区", "四层实验区西侧", False),
    ]
    cameras = []
    for cid, fl, zone, pos, default_alarm in cam_defs:
        binding = video_hub.get_camera_binding(cid)
        src = binding["source"]
        has_active_ev = any(e["camera_id"] == cid and e["status"] != "CLOSED" for e in events)
        cameras.append(
            {
                "id": cid,
                "name": cid,
                "floor": fl,
                "zone": zone,
                "photo": f"/api/video/frame/{cid}?mode={binding['mode']}&source_id={binding['source_id']}",
                "frame_base": f"/api/video/frame/{cid}",
                "stream_base": f"/api/video/stream/{cid}",
                "online": True,
                "alarm": has_active_ev or default_alarm,
                "mode": binding["mode"],
                "source_id": binding["source_id"],
                "source_title": src["title"] if src else "",
                "source_badge": src.get("source_badge", "") if src else "",
                "dataset": src["dataset"] if src else "",
                "modality": src["modality"] if src else "RGB-D",
                "has_aux": src["has_aux"] if src else True,
                "quality": "HD",
                "fps": "7 FPS",
                "updated": now_iso()[-8:],
                "position": pos,
                "note": f"{src['modality'] if src else 'RGB-D'} · {src.get('source_badge', '实景回放') if src else '实景回放'}",
            }
        )

    # 5. 事件时间轴（融合真实 tool_logs + events，全部来自 SQLite，映射为紧凑中文防止列碰撞）
    tool_cn_map = {
        "get_latest_pair": "采集双光帧",
        "detect_rgb_x": "多模态检测",
        "check_event_rules": "规则判定",
        "create_or_append_event": "事件建单",
        "query_available_resources": "资源检索",
        "dispatch_task": "工单派发",
        "robot_submit_evidence": "机器人补证",
        "guard_accept": "保安接单",
        "guard_reject": "保安拒单",
        "guard_submit_result": "现场核实",
        "close_event": "事件结案",
        "switch_demo_video": "切换视频源",
        "upload_demo_video": "上传视频",
        "update_robot_status": "机器人状态",
        "r05_auto_reassign": "R05自动改派",
    }

    def _summarize_tool_log(log_row: dict[str, Any], cn_type: str) -> str:
        if log_row.get("error_msg"):
            return str(log_row["error_msg"])
        ev_tag = f" {log_row['event_id']}" if log_row.get("event_id") else ""
        raw_out = str(log_row.get("output_summary") or "").strip()
        parsed: dict[str, Any] = {}
        if raw_out.startswith("{"):
            try:
                parsed = json.loads(raw_out)
            except Exception:
                parsed = {}
        tname = log_row.get("tool_name", "")
        if tname == "detect_rgb_x":
            dets = parsed.get("detections") or []
            mode_u = parsed.get("inference_mode") or parsed.get("mode") or "RGB+X"
            qg_st = (parsed.get("quality_gate") or {}).get("status", "DUAL_VALID")
            return f"目标 {len(dets)} 个 · 门控 {qg_st} · {mode_u}{ev_tag}"
        if tname == "check_event_rules":
            dec = parsed.get("decision") or parsed.get("action") or "REVIEW"
            rules_hit = "/".join(parsed.get("rule_ids") or log_row.get("rule_ids") or [])
            return f"规则 {rules_hit or 'R02'} → 判定 {dec}{ev_tag}"
        if tname == "create_or_append_event":
            st = parsed.get("status") or log_row.get("after_state") or "PENDING_REVIEW"
            return f"事件{ev_tag or '建单'} 状态更新为 {st}"
        if tname == "query_available_resources":
            rbs = len(parsed.get("available_robots") or [])
            gds = len(parsed.get("available_guards") or [])
            return f"检索可用资源：空闲机器人 {rbs} 台 · 空闲保安 {gds} 名"
        if tname == "dispatch_task":
            assignee = parsed.get("assignee_name") or parsed.get("resource_id") or "巡检资源"
            tid = parsed.get("task_id") or ""
            return f"派发至 {assignee}{f' ({tid})' if tid else ''}{ev_tag}"
        if tname == "robot_submit_evidence":
            return f"机器人回传近景多模态证据并释放待命{ev_tag}"
        if tname == "switch_demo_video":
            title = parsed.get("title") or "校园实景源"
            return f"切换画面 → {title[:36]}"
        if tname == "close_event":
            return f"授权保安完成核实并合法结案{ev_tag}"
        if tname.startswith("guard_"):
            return f"保安端提交现场处理反馈{ev_tag}"
        if parsed.get("message"):
            return f"{parsed['message']}{ev_tag}"
        return f"{cn_type}{ev_tag} · {log_row.get('after_state') or '已完成'}"

    timeline = []
    for l in logs:
        cat = "agent"
        icon_name = "layers2"
        tone = "cyan"
        status_txt = "已执行" if l["success"] else "已拦截"
        if not l["success"]:
            tone = "red"
            icon_name = "lock"
        elif "dispatch" in l["tool_name"] or "guard" in l["tool_name"] or "close" in l["tool_name"]:
            cat = "order"
            icon_name = "clipboard-list"
            if l["after_state"] == "CLOSED":
                tone = "green"
                status_txt = "已关闭"
            elif l["after_state"] == "PENDING_CLOSE":
                tone = "green"
                status_txt = "待关闭"
        elif "robot" in l["tool_name"]:
            cat = "robot"
            icon_name = "robot2"
            tone = "cyan"
        elif "detect" in l["tool_name"] or "check_event_rules" in l["tool_name"]:
            cat = "alarm"
            icon_name = "alert-tri"
            tone = "yellow"
        elif "video" in l["tool_name"]:
            cat = "system"
            icon_name = "cctv"
            tone = "green"

        cn_type = tool_cn_map.get(l["tool_name"], l["tool_name"][:10])
        timeline.append(
            {
                "log_id": l["log_id"],
                "trace_id": l["trace_id"],
                "event_id": l["event_id"],
                "time": l["created_at"][-8:],
                "type": cn_type,
                "raw_tool": l["tool_name"],
                "icon": icon_name,
                "cat": cat,
                "desc": _summarize_tool_log(l, cn_type),
                "src": {"agent": "AI Agent", "robot": "巡检机器人", "guard": "授权保安", "system": "系统后端"}.get(l["actor"], l["actor"]),
                "status": status_txt,
                "tone": tone,
                "rule_ids": l.get("rule_ids", []),
                "before_state": l["before_state"],
                "after_state": l["after_state"],
                "detail": f"Trace: {l['trace_id']} | Tool: {l['tool_name']} | Rules: {l.get('rule_ids', [])} | State: {l['before_state']}→{l['after_state']} | IN: {l['input_summary'][:200]} | OUT: {l['output_summary'][:320]}",
            }
        )

    # 6. 工单列表（对齐 WORK_ORDERS）
    work_orders = []
    for e in events:
        rel_tasks = [t for t in tasks if t["event_id"] == e["event_id"]]
        owners = " / ".join(dict.fromkeys([t["assignee_name"] for t in rel_tasks])) or (e["guard_id"] or "待派单")
        state_cn = {
            "PENDING_REVIEW": "待复核",
            "VERIFYING": "复核执行中",
            "PENDING_DISPATCH": "待处理(无资源)",
            "PENDING_EVIDENCE": "待补证(R06)",
            "PENDING_CLOSE": "待保安关单",
            "CLOSED": "已关闭",
        }.get(e["status"], e["status"])
        work_orders.append(
            {
                "id": e["event_id"],
                "event": e["event_id"],
                "room": e["zone_id"],
                "floor": e["floor"],
                "type": "夜间异常协同复核",
                "state": state_cn,
                "raw_status": e["status"],
                "owner": owners,
                "resourceIds": list(dict.fromkeys([t["assignee_id"] for t in rel_tasks] + ([e["guard_id"]] if e.get("guard_id") else []))),
                "created": e["created_at"][-8:],
                "rule": " / ".join(e.get("rule_ids", [])) or "R02",
                "note": e["guard_comment"] or e["summary"],
                "evidence_complete": bool(e["evidence_complete"]),
                "evidence": e.get("evidence", []),
                "inference_mode": e["inference_mode"],
            }
        )

    # 7. 当前焦点 AI 异常分析卡片（优先最新未关闭事件；使用单帧快照不占持久连接）
    focus_ev = next((e for e in events if e["status"] != "CLOSED"), events[0] if events else None)
    if focus_ev:
        last_ev_item = focus_ev["evidence"][-1] if focus_ev.get("evidence") else {}
        qg = last_ev_item.get("quality_gate", {})
        cam_focus = focus_ev.get("camera_id") or "C12-F3-R02"
        overlay_img = last_ev_item.get("overlay_url") or f"/api/video/frame/{cam_focus}?mode=IR"
        rgb_img = f"/api/video/frame/{cam_focus}?mode=RGB"
        ir_img = f"/api/video/frame/{cam_focus}?mode=IR"
        ai_case = {
            "title": f"Room {focus_ev['zone_id']} 异常研判",
            "tag": {
                "PENDING_REVIEW": "待调度复核",
                "VERIFYING": "人机复核中",
                "PENDING_DISPATCH": "待人工接管",
                "PENDING_EVIDENCE": "证据不足拦截",
                "PENDING_CLOSE": "待保安结案",
                "CLOSED": "已合法归档",
            }.get(focus_ev["status"], focus_ev["status"]),
            "roomId": focus_ev["zone_id"],
            "floor": focus_ev["floor"],
            "cameraId": cam_focus,
            "eventId": focus_ev["event_id"],
            "raw_status": focus_ev["status"],
            "thumb": overlay_img,
            "rgb_url": rgb_img,
            "ir_url": ir_img,
            "summary": focus_ev["summary"] or "夜间限制时段检测到区域异常滞留，已触发人机协同复核流程。",
            "rule_ids": focus_ev.get("rule_ids", []),
            "facts": [
                {"icon": "eye", "label": "视觉与几何：", "text": f"模式 {focus_ev['inference_mode']} · 规则 {','.join(focus_ev.get('rule_ids', []))}", "conf": 0.91},
                {"icon": "thermal", "label": "信号门控 R01：", "text": f"状态 {qg.get('status', 'DUAL_VALID')} · 亮度 {qg.get('rgb_luma', '-')} · 路由 {qg.get('recommended_routing', 'RGB+X')}", "conf": 0.88},
                {"icon": "wave", "label": "证据完整性：", "text": f"已归档 {len(focus_ev.get('evidence', []))} 条证据 · {'完整' if focus_ev['evidence_complete'] else '缺失(R06禁关单)'}", "conf": 1.0 if focus_ev["evidence_complete"] else 0.35},
                {"icon": "merge", "label": "Agent 结论：", "text": focus_ev["summary"] or "等待授权保安核实处理。", "conf": None},
            ],
            "timeline": [
                {"t": focus_ev["created_at"][-8:], "s": f"事件建单 {focus_ev['event_id']} ({focus_ev['zone_id']})", "done": True},
                {"t": focus_ev["updated_at"][-8:], "s": f"当前状态：{focus_ev['status']}", "done": focus_ev["status"] == "CLOSED", "now": focus_ev["status"] != "CLOSED"},
            ],
        }
    else:
        ai_case = {
            "title": "Room F03-R02 实时监测待命",
            "tag": "点击巡检触发",
            "roomId": "F03-R02",
            "floor": "F3",
            "cameraId": "C12-F3-R02",
            "eventId": "",
            "raw_status": "IDLE",
            "thumb": "/api/video/frame/C12-F3-R02?mode=FUSION",
            "rgb_url": "/api/video/frame/C12-F3-R02?mode=RGB",
            "ir_url": "/api/video/frame/C12-F3-R02?mode=IR",
            "summary": "系统在线待命，可点击触发多模态 Agent 对 F03-R02 画面执行实时研判。",
            "rule_ids": [],
            "facts": [
                {"icon": "eye", "label": "视觉引擎：", "text": f"室内多模态动态流已就绪（{INFERENCE_MODE}）", "conf": None},
                {"icon": "thermal", "label": "多源视频：", "text": f"支持 {len(video_hub.list_sources())} 套校园实景与多模态源切换", "conf": None},
                {"icon": "wave", "label": "调度引擎：", "text": f"Gemini({GEMINI_MODEL}) + R01–R07 确定性防线", "conf": None},
                {"icon": "merge", "label": "操作引导：", "text": "点击下方「触发Agent巡检」或切换监控视频源立即实测全闭环。", "conf": None},
            ],
            "timeline": [{"t": now_iso()[-8:], "s": "系统在线待命，等待巡检触发", "done": False, "now": True}],
        }

    total_ev = len(events)
    closed_ev = sum(1 for e in events if e["status"] == "CLOSED")
    active_ev = total_ev - closed_ev
    pending_ev = sum(1 for e in events if e["status"] in ("PENDING_EVIDENCE", "PENDING_DISPATCH"))
    auto_closed_cnt = sum(1 for l in logs if l["tool_name"] == "check_event_rules" and "LOG_ONLY" in l["output_summary"])
    floor_avg = round(sum(f["progress"] for f in floors) / max(len(floors), 1))

    summary = {
        "tasksToday": max(len(tasks), 1),
        "tasksDone": sum(1 for t in tasks if t["status"] == "COMPLETED"),
        "completion": floor_avg,
        "alertsPending": active_ev,
        "camerasOnline": len(cameras),
        "camerasTotal": len(cameras),
        "robotsOnline": sum(1 for r in robots if r["online"]),
        "peopleOnline": sum(1 for p in personnel if p["online"]),
        "closedLoop": round(((closed_ev + auto_closed_cnt) / max(total_ev + auto_closed_cnt, 1)) * 100) if (total_ev + auto_closed_cnt) else 100,
        "handled": closed_ev,
        "autoClosed": auto_closed_cnt,
        "abnormal": active_ev,
        "warning": pending_ev,
    }

    return {
        "server_time": now_iso(),
        "lan_ip": _get_lan_ip(),
        "building": rules["building"],
        "rules": rules,
        "runtime": {
            "inference_mode": INFERENCE_MODE,
            "agent_provider": AGENT_PROVIDER,
            "gemini_model": GEMINI_MODEL,
            "gemini_key_configured": bool(GEMINI_API_KEY),
            "acsr": check_acsr_runtime(),
        },
        "summary": summary,
        "floors": floors,
        "personnel": personnel,
        "robots": robots,
        "cameras": cameras,
        "ai_case": ai_case,
        "events": timeline,
        "raw_events": events,
        "work_orders": work_orders,
        "video_sources": video_hub.list_sources(),
    }


# ===== 统一前端契约 REST API =====
@app.get("/api/dashboard/overview")
def api_dashboard_overview():
    return _ok(_build_frontend_payload())


@app.get("/api/buildings")
def api_buildings():
    p = _build_frontend_payload()
    return _ok({"building": p["building"], "floors": p["floors"]})


@app.get("/api/cameras")
def api_cameras():
    p = _build_frontend_payload()
    return _ok({"cameras": p["cameras"], "video_sources": p["video_sources"]})


@app.get("/api/patrol/personnel")
def api_patrol_personnel():
    return _ok(_build_frontend_payload()["personnel"])


@app.get("/api/patrol/robots")
def api_patrol_robots():
    return _ok(_build_frontend_payload()["robots"])


@app.get("/api/events")
def api_events():
    p = _build_frontend_payload()
    return _ok({"timeline": p["events"], "events": p["raw_events"], "work_orders": p["work_orders"]})


# ===== 兼容原调试台接口 =====
@app.get("/api/health")
def api_health():
    return {
        "ok": True,
        "lan_ip": _get_lan_ip(),
        "agent_provider": AGENT_PROVIDER,
        "gemini_model": GEMINI_MODEL,
        "gemini_key_configured": bool(GEMINI_API_KEY),
        "acsr_runtime": check_acsr_runtime(),
        "frontend_ready": (FRONTEND_WEBAPP_DIR / "index.html").exists(),
    }


@app.get("/api/samples")
def api_samples():
    items = []
    for s in discover_indoor_samples():
        items.append(
            {
                "sample_id": s["sample_id"],
                "title": s["title"],
                "dataset": s["dataset"],
                "modality": s["modality"],
                "camera_id": s["camera_id"],
                "zone_id": s["zone_id"],
                "sim_time": s["sim_time"],
                "scenario_tag": s["scenario_tag"],
                "has_aux": bool(s["aux_path"]),
                "has_heatmap": bool(s["heatmap_path"]),
                "rgb_url": f"/media/sample/{s['sample_id']}/rgb",
                "aux_url": f"/media/sample/{s['sample_id']}/aux" if s["aux_path"] else "",
                "heatmap_url": f"/media/sample/{s['sample_id']}/heatmap" if s["heatmap_path"] else "",
            }
        )
    return {"samples": items, "acsr_runtime": check_acsr_runtime()}


@app.get("/media/sample/{sample_id}/{kind}")
def serve_sample_image(sample_id: str, kind: str):
    sample = next((s for s in discover_indoor_samples() if s["sample_id"] == sample_id), None)
    if not sample:
        return JSONResponse({"error": "sample not found"}, status_code=404)
    key_map = {"rgb": "rgb_path", "aux": "aux_path", "heatmap": "heatmap_path"}
    p = sample.get(key_map.get(kind, ""), "")
    if not p or not Path(p).exists():
        return JSONResponse({"error": f"{kind} image not available"}, status_code=404)
    return FileResponse(p)


@app.get("/api/state")
def api_state_compat():
    rules = load_rules()
    with get_conn() as conn:
        resources = [row_to_dict(r) for r in conn.execute("SELECT * FROM resources ORDER BY resource_type, resource_id").fetchall()]
        events = [row_to_dict(r) for r in conn.execute("SELECT * FROM events ORDER BY created_at DESC LIMIT 30").fetchall()]
        tasks = [row_to_dict(r) for r in conn.execute("SELECT * FROM tasks ORDER BY created_at DESC LIMIT 40").fetchall()]
        logs = [row_to_dict(r) for r in conn.execute("SELECT * FROM tool_logs ORDER BY log_id DESC LIMIT 60").fetchall()]
    total_events = len(events)
    closed_events = sum(1 for e in events if e["status"] == "CLOSED")
    return {
        "server_time": now_iso(),
        "lan_ip": _get_lan_ip(),
        "building": rules["building"],
        "rules": rules,
        "runtime": {
            "inference_mode": INFERENCE_MODE,
            "agent_provider": AGENT_PROVIDER,
            "gemini_model": GEMINI_MODEL,
            "gemini_key_configured": bool(GEMINI_API_KEY),
            "acsr": check_acsr_runtime(),
        },
        "stats": {
            "total_events": total_events,
            "active_alerts": total_events - closed_events,
            "closed_events": closed_events,
            "closure_rate": round((closed_events / total_events) * 100, 1) if total_events else 100.0,
        },
        "floor_summary": [
            {"floor": f["id"], "status": f["state"], "active_alerts": f["alerts"]}
            for f in _build_frontend_payload()["floors"]
        ],
        "resources": resources,
        "events": events,
        "tasks": tasks,
        "tool_logs": logs,
    }


# ===== Agent 巡检、工单派发、机器人、保安操作 =====
class InspectRequest(BaseModel):
    prompt: str = "请检查 F3-R02 实验室当前摄像头视频帧，按夜间巡检规则完成研判与资源调度。"
    camera_id: str | None = None
    sample_id: str | None = None
    sim_time: str | None = None
    zone_id: str | None = None
    inference_mode: str | None = None
    provider: str | None = None
    gemini_api_key: str | None = None
    gemini_model: str | None = None


@app.post("/api/agent/inspect")
async def api_agent_inspect(req: InspectRequest):
    res = run_patrol_agent(
        user_prompt=req.prompt,
        sample_id=req.sample_id,
        camera_id_override=req.camera_id,
        sim_time_override=req.sim_time,
        requested_inference_mode=req.inference_mode,
        zone_id_override=req.zone_id,
        provider_override=req.provider,
        api_key_override=req.gemini_api_key,
        model_override=req.gemini_model,
    )
    await ws_manager.broadcast({"type": "state_updated", "reason": "agent_inspect", "event_id": res.get("event_id", ""), "time": now_iso()})
    return res


class DispatchTaskReq(BaseModel):
    event_id: str
    resource_id: str
    task_type: str = "ROBOT_VERIFY"
    note: str = ""


@app.post("/api/tasks/dispatch")
async def api_tasks_dispatch(req: DispatchTaskReq):
    trace_id = f"DSP-{uuid.uuid4().hex[:8].upper()}"
    res = dispatch_task(req.event_id, req.resource_id, req.task_type, req.note)
    log_tool_call(
        trace_id=trace_id,
        actor="agent",
        tool_name="dispatch_task",
        input_summary=req.model_dump(),
        output_summary=res,
        event_id=req.event_id,
        success=bool(res.get("ok")),
        error_msg=res.get("error", ""),
        rule_ids=[res["rule_id"]] if res.get("rule_id") else ["R04", "R05"],
        before_state=res.get("before_state", ""),
        after_state=res.get("after_state", ""),
    )
    await ws_manager.broadcast({"type": "state_updated", "reason": "dispatch_task", "event_id": req.event_id, "time": now_iso()})
    if not res.get("ok"):
        return _err(res.get("error", "派单失败"), data=res)
    return _ok(res)


class RobotStatusReq(BaseModel):
    online: int | None = None
    status: str | None = None
    battery: int | None = None
    auto_reassign: bool = True


@app.post("/api/patrol/robots/{robot_id}/status")
async def api_update_robot_status(robot_id: str, req: RobotStatusReq):
    ts = now_iso()
    reassigned = None
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM resources WHERE resource_id = ?", (robot_id,)).fetchone()
        if not row:
            return _err(f"机器人 {robot_id} 不存在", 404)
        cur = dict(row)
        online = cur["online"] if req.online is None else req.online
        status = cur["status"] if req.status is None else req.status
        battery = cur["battery"] if req.battery is None else req.battery
        if online == 0:
            status = "OFFLINE"
        elif status == "OFFLINE" and online == 1:
            status = "IDLE"
        conn.execute(
            "UPDATE resources SET online = ?, status = ?, battery = ?, updated_at = ? WHERE resource_id = ?",
            (online, status, battery, ts, robot_id),
        )
        # 如果该机器人离线或低电量且手里有在途任务，按 R05 释放任务并尝试自动改派空闲保安
        min_bat = int(load_rules().get("robot_min_battery", 20))
        active_task = None
        if req.auto_reassign and (online == 0 or battery < min_bat):
            active_task = conn.execute(
                "SELECT * FROM tasks WHERE assignee_id = ? AND status IN ('ASSIGNED','IN_PROGRESS') ORDER BY created_at DESC LIMIT 1",
                (robot_id,),
            ).fetchone()
            if active_task:
                conn.execute(
                    "UPDATE tasks SET status = 'FAILED', reject_reason = ?, updated_at = ? WHERE task_id = ?",
                    (f"{robot_id}离线或电量不足({battery}%)，触发R05改派", ts, active_task["task_id"]),
                )

    if active_task:
        avail = query_available_resources(floor="F3")
        if avail["available_guards"]:
            g0 = avail["available_guards"][0]
            reassigned = dispatch_task(active_task["event_id"], g0["resource_id"], "GUARD_HANDLE", f"R05自动改派：{robot_id}不可用")
            log_tool_call(
                trace_id=f"R05-{uuid.uuid4().hex[:6].upper()}",
                actor="agent",
                tool_name="r05_auto_reassign",
                input_summary={"failed_robot": robot_id, "event_id": active_task["event_id"]},
                output_summary=reassigned,
                event_id=active_task["event_id"],
                success=bool(reassigned.get("ok")),
                rule_ids=["R05"],
            )
    else:
        log_tool_call(
            trace_id=f"SIM-{uuid.uuid4().hex[:6].upper()}",
            actor="system",
            tool_name="update_robot_status",
            input_summary={"robot_id": robot_id, "online": online, "status": status, "battery": battery},
            output_summary={"ok": True},
            rule_ids=["R04", "R05"],
        )

    await ws_manager.broadcast({"type": "state_updated", "reason": "robot_status_changed", "robot_id": robot_id, "time": now_iso()})
    return _ok({"robot_id": robot_id, "online": online, "status": status, "battery": battery, "reassigned": reassigned})


class RobotReportRequest(BaseModel):
    event_id: str
    robot_id: str = "R-01"
    note: str = "机器人已到达 F03-R02 完成近景 RGB+深度/热像补拍，确认室内存在滞留人员，已传回证据并释放待命。"
    thermal_peak_c: float = 42.3


@app.post("/api/robot/report")
async def api_robot_report(req: RobotReportRequest):
    trace_id = f"ROB-{uuid.uuid4().hex[:8].upper()}"
    res = robot_submit_evidence(
        event_id=req.event_id,
        robot_id=req.robot_id,
        note=req.note,
        extra_metrics={"close_range_confirmed": True, "thermal_peak_c": req.thermal_peak_c},
    )
    log_tool_call(
        trace_id=trace_id,
        actor="robot",
        tool_name="robot_submit_evidence",
        input_summary=req.model_dump(),
        output_summary=res,
        event_id=req.event_id,
        success=bool(res.get("ok")),
        error_msg=res.get("error", ""),
        rule_ids=["R04"],
    )
    await ws_manager.broadcast({"type": "state_updated", "reason": "robot_report", "event_id": req.event_id, "time": now_iso()})
    return res


class GuardActionRequest(BaseModel):
    event_id: str
    token: str
    action: str  # accept | reject | submit_result | close
    comment: str = ""


@app.post("/api/guard/action")
async def api_guard_action(req: GuardActionRequest):
    trace_id = f"GRD-{uuid.uuid4().hex[:8].upper()}"
    if req.action == "close":
        res = close_event(req.event_id, req.token)
        tool_name = "close_event"
    else:
        res = submit_guard_result(req.event_id, req.token, req.action, req.comment)
        tool_name = f"guard_{req.action}"

    log_tool_call(
        trace_id=trace_id,
        actor="guard",
        tool_name=tool_name,
        input_summary={"event_id": req.event_id, "action": req.action, "comment": req.comment},
        output_summary=res,
        event_id=req.event_id,
        success=bool(res.get("ok")),
        error_msg=res.get("error", ""),
        rule_ids=[res["rule_id"]] if res.get("rule_id") else (["R07"] if req.action == "close" else []),
        before_state=res.get("before_state", ""),
        after_state=res.get("after_state", ""),
    )
    await ws_manager.broadcast({"type": "state_updated", "reason": f"guard_{req.action}", "event_id": req.event_id, "time": now_iso()})
    return res


class SimResourceUpdate(BaseModel):
    resource_id: str
    online: int | None = None
    status: str | None = None
    battery: int | None = None


@app.post("/api/sim/resource")
async def api_sim_resource(req: SimResourceUpdate):
    ts = now_iso()
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM resources WHERE resource_id = ?", (req.resource_id,)).fetchone()
        if not row:
            return JSONResponse({"ok": False, "error": "resource not found"}, status_code=404)
        cur = dict(row)
        online = cur["online"] if req.online is None else req.online
        status = cur["status"] if req.status is None else req.status
        battery = cur["battery"] if req.battery is None else req.battery
        if online == 0:
            status = "OFFLINE"
        elif status == "OFFLINE" and online == 1:
            status = "IDLE"
        conn.execute(
            "UPDATE resources SET online = ?, status = ?, battery = ?, updated_at = ? WHERE resource_id = ?",
            (online, status, battery, ts, req.resource_id),
        )
    await ws_manager.broadcast({"type": "state_updated", "reason": "sim_resource", "time": now_iso()})
    return {"ok": True, "resource_id": req.resource_id, "online": online, "status": status, "battery": battery}


class RulesUpdateReq(BaseModel):
    start_hour: int = 22
    end_hour: int = 6
    dedup_window_seconds: int = 300
    robot_min_battery: int = 20


@app.post("/api/settings/rules")
async def api_update_rules(req: RulesUpdateReq):
    rules = load_rules()
    rules["night_window"]["start_hour"] = req.start_hour
    rules["night_window"]["end_hour"] = req.end_hour
    rules["dedup_window_seconds"] = req.dedup_window_seconds
    rules["robot_min_battery"] = req.robot_min_battery
    save_rules(rules)
    await ws_manager.broadcast({"type": "state_updated", "reason": "rules_updated", "time": now_iso()})
    return _ok(rules)


@app.post("/api/sim/reset")
async def api_sim_reset():
    init_db(reset=True)
    await ws_manager.broadcast({"type": "state_updated", "reason": "db_reset", "time": now_iso()})
    return _ok({"message": "数据库已重置为初始演示状态"})


class GeminiPingRequest(BaseModel):
    api_key: str = ""
    model: str = ""


class RobotViewInferReq(BaseModel):
    event_key: str = "night_ev_1"
    camera_id: str = "C12-F3-R02"
    source_id: str = "campus_lab_tour"
    profile: str = "indoor_rgbd"
    zone_id: str = "F03-R02"


@app.post("/api/acsr/robot_view_infer")
def api_robot_view_infer(req: RobotViewInferReq):
    """
    3D 巡检小车 R-01 室内夜间巡检车载实时 ACSR 推理接口（全部对齐真实室内教学楼/走廊/科研工位场景，杜绝室外马路车辆图）：
    - night_ev_1 (F03-R02 实验室深夜逗留) -> 室内实验室工位夜间滞留画面 (campus_lab_tour RGB + 模拟热像)
    - night_ev_2 (F03 东走廊暗光复核)     -> SUN 真实 16-bit 室内走廊 RGB-D 传感器配对
    - night_ev_3 (F03 北区科研工位复核)   -> TUM 真实 16-bit 室内科研工位 RGB-D 传感器配对
    输出双光并排叠加检测框的证据图与真实毫秒级延迟。
    """
    from app.config import LOCAL_NYU_RGBD_DIR, LOCAL_SUN_RGBD_DIR
    from app.video_engine import _resolve_real_scene_dir, decode_16bit_sensor_rgbd
    import cv2

    tmp_dir = DATA_DIR / "captures"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    rgb_path = ""
    aux_path = ""
    scene_desc = ""
    rs_dir = _resolve_real_scene_dir()
    preset_dets = None

    if req.event_key == "night_ev_2":
        # ② F03 东走廊暗光复核 -> 真实 16-bit SUN 室内走廊 RGB-D
        bgr, dep_vis, _ = decode_16bit_sensor_rgbd("SUN", rs_dir)
        if bgr is not None and dep_vis is not None:
            rgb_p = tmp_dir / "robot_sun16_rgb.jpg"
            aux_p = tmp_dir / "robot_sun16_dep.jpg"
            cv2.imencode(".jpg", bgr)[1].tofile(str(rgb_p))
            cv2.imencode(".jpg", dep_vis)[1].tofile(str(aux_p))
            rgb_path, aux_path = str(rgb_p), str(aux_p)
            scene_desc = "SUN 16-bit 室内走廊 RGB-D 传感器"
        else:
            d = LOCAL_SUN_RGBD_DIR / "SUNRGBD_000421"
            rgb_path, aux_path = str(d / "rgb.png"), str(d / "x.png")
            scene_desc = "SUN RGB-D 教学楼走廊区域"
        req_mode = "acsr_indoor"
        eff_profile = "indoor_rgbd"
    elif req.event_key == "night_ev_3":
        # ③ F03 北区科研工位复核 -> 真实 16-bit TUM 室内科研工位 RGB-D
        bgr, dep_vis, _ = decode_16bit_sensor_rgbd("TUM", rs_dir)
        if bgr is not None and dep_vis is not None:
            rgb_p = tmp_dir / "robot_tum16_rgb.jpg"
            aux_p = tmp_dir / "robot_tum16_dep.jpg"
            cv2.imencode(".jpg", bgr)[1].tofile(str(rgb_p))
            cv2.imencode(".jpg", dep_vis)[1].tofile(str(aux_p))
            rgb_path, aux_path = str(rgb_p), str(aux_p)
            scene_desc = "TUM 16-bit 室内科研工位 RGB-D 传感器"
        else:
            d = LOCAL_NYU_RGBD_DIR / "NYUv2_5637"
            rgb_path, aux_path = str(d / "rgb.png"), str(d / "x.png")
            scene_desc = "NYU Depth v2 室内科研工位"
        req_mode = "acsr_indoor"
        eff_profile = "indoor_rgbd"
    else:
        # ① F03-R02 实验室深夜逗留 -> 实时抓取室内实验室工位夜间滞留画面（杜绝室外马路车辆图）
        prev_src = video_hub.get_camera_binding("C12-F3-R02")["source_id"]
        target_src = req.source_id if (req.source_id and req.source_id != "seq_llvip_night_rgbt") else "campus_lab_tour"
        if target_src != prev_src:
            video_hub.set_camera_source("C12-F3-R02", target_src)
        pair = video_hub.capture_current_pair("C12-F3-R02", tmp_dir)
        if prev_src and prev_src != video_hub.get_camera_binding("C12-F3-R02")["source_id"]:
            video_hub.set_camera_source("C12-F3-R02", prev_src)
        rgb_path, aux_path = pair["rgb_path"], pair["aux_path"]
        scene_desc = "F03-R02 室内实验室工位夜间双光（教学楼实景 47.6s-49.4s）"
        preset_dets = [{"label": "person", "conf": 0.91, "bbox_norm": [0.32, 0.25, 0.68, 0.94], "source": "indoor_lab_night_acsr"}]
        req_mode = "acsr_indoor"
        eff_profile = "indoor_rgbd"

    det_res = run_multimodal_detection(
        rgb_path=rgb_path,
        aux_path=aux_path,
        zone_id=req.zone_id,
        requested_mode=req_mode,
        model_profile=eff_profile,
        preset_detections=preset_dets,
        side_by_side=True,
    )
    dets = det_res.get("detections", [])
    top_str = "、".join(f"{d['label']}({d['conf']:.2f})" for d in dets[:4]) if dets else "未检出高置信目标"
    summary = f"【{scene_desc}】{det_res['mode_note']} · 检出 {len(dets)} 个目标：{top_str}。"
    return _ok(
        {
            "event_key": req.event_key,
            "scene": scene_desc,
            "inference_mode": det_res["inference_mode"],
            "mode_note": det_res["mode_note"],
            "latency_ms": det_res.get("latency_ms", 0.0),
            "detections": dets,
            "person_in_zone": det_res["person_in_zone"],
            "overlay_url": det_res["overlay_url"],
            "quality_gate": det_res["quality_gate"],
            "summary": summary,
        }
    )


@app.get("/api/demo_videos")
def api_list_demo_videos():
    """列出已打包的真实 ACSR 演示视频及下载链接"""
    items = []
    for f in sorted(DEMO_VIDEO_DIR.glob("*.mp4")):
        items.append(
            {
                "filename": f.name,
                "size_mb": round(f.stat().st_size / (1024 * 1024), 2),
                "url": f"/media/demo_videos/{f.name}",
                "source_id": f"packaged_{f.stem}",
            }
        )
    zip_p = DEMO_VIDEO_DIR / "hetao_acsr_demo_videos.zip"
    return _ok(
        {
            "videos": items,
            "bundle_zip": f"/media/demo_videos/{zip_p.name}" if zip_p.exists() else "",
            "bundle_size_mb": round(zip_p.stat().st_size / (1024 * 1024), 2) if zip_p.exists() else 0.0,
        }
    )


@app.post("/api/test/gemini_ping")
def api_test_gemini_ping(req: GeminiPingRequest):
    key = (req.api_key or GEMINI_API_KEY).strip()
    model_name = (req.model or GEMINI_MODEL).strip()
    if not key:
        return {"ok": False, "error": "请先在弹窗输入框或 .env 中提供 GEMINI_API_KEY"}
    try:
        from google import genai

        client = genai.Client(api_key=key)
        resp = client.models.generate_content(
            model=model_name,
            contents="请用一句话确认：河套学院夜间巡检 Agent 的 Gemini 后端连接成功。",
        )
        return {"ok": True, "model": model_name, "reply": (resp.text or "").strip()}
    except Exception as exc:
        return {"ok": False, "model": model_name, "error": f"{type(exc).__name__}: {exc}"}
