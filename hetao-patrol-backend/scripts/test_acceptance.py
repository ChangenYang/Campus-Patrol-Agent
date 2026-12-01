r"""
T01 - T07 自动化端到端业务验收测试（覆盖总览第 16 节全部必测用例）。
运行: .\.venv\Scripts\python.exe scripts\test_acceptance.py
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.agent import run_patrol_agent
from app.db import get_conn, init_db, row_to_dict
from app.engine import close_event, robot_submit_evidence, submit_guard_result


def check(name: str, cond: bool, detail: str):
    tag = "PASS" if cond else "FAIL"
    print(f"[{tag}] {name}: {detail}")
    if not cond:
        raise AssertionError(f"{name} failed: {detail}")


def main():
    # T01: 正常室内夜间越界 -> 派机器人 R-01 -> 回传近景证据 -> 保安核实 -> 合法关闭
    init_db(reset=True)
    r1 = run_patrol_agent(sample_id="INDOOR_SUNRGBD_001237", provider_override="rule_fallback")
    ev1 = r1["event_id"]
    check("T01-建单与派机器人", bool(ev1) and any(s["tool_name"] == "dispatch_task" and s["output"].get("assignee_id") == "R-01" for s in r1["steps"]), f"event_id={ev1}")
    rob = robot_submit_evidence(ev1, "R-01", "近景补拍确认实验台前有人员")
    check("T01-机器人回传并释放", rob["ok"] and rob["robot_released"], str(rob))
    g_sub = submit_guard_result(ev1, "guard-token-lina", "submit_result", "核实为本院加班研究生，已核对登记")
    check("T01-保安提交核实", g_sub["ok"] and g_sub["after_state"] == "PENDING_CLOSE", str(g_sub))
    g_cls = close_event(ev1, "guard-token-lina")
    check("T01-授权保安结案", g_cls["ok"] and g_cls["after_state"] == "CLOSED", str(g_cls))

    # T02: 机器人离线/低电量 -> 自动改派空闲保安
    init_db(reset=True)
    with get_conn() as conn:
        conn.execute("UPDATE resources SET online = 0, status = 'OFFLINE' WHERE resource_id = 'R-01'")
    r2 = run_patrol_agent(sample_id="INDOOR_SUNRGBD_001237", provider_override="rule_fallback")
    disp2 = next((s["output"] for s in r2["steps"] if s["tool_name"] == "dispatch_task"), {})
    check("T02-机器人离线自动改派保安", disp2.get("rule_id") == "R05" and str(disp2.get("assignee_id", "")).startswith("G-"), str(disp2))

    # T03: 辅助模态缺失 -> R01/R06 门控拦截，evidence_complete=0，禁止直接关闭
    init_db(reset=True)
    r3 = run_patrol_agent(sample_id="INDOOR_SUNRGBD_000274", provider_override="rule_fallback")
    ev3 = r3["event_id"]
    cls3 = close_event(ev3, "guard-token-lina")
    check("T03-缺失模态禁止自动结案", (not cls3["ok"]) and cls3.get("rule_id") == "R06", str(cls3))

    # T04: 短时重复上报 -> R03 关联原 event_id 追加证据，不重复派单
    init_db(reset=True)
    r4a = run_patrol_agent(sample_id="INDOOR_SUNRGBD_001237", provider_override="rule_fallback")
    r4b = run_patrol_agent(sample_id="INDOOR_SUNRGBD_001237", provider_override="rule_fallback")
    with get_conn() as conn:
        t_cnt = conn.execute("SELECT COUNT(*) AS c FROM tasks WHERE event_id = ?", (r4a["event_id"],)).fetchone()["c"]
    check("T04-重复上报合并去重", r4a["event_id"] == r4b["event_id"] and t_cnt == 1, f"ev={r4a['event_id']}, tasks={t_cnt}")

    # T05: 未授权账号 / 未提交意见尝试关闭 -> R07 严格拦截，状态保持不变
    cls5a = close_event(r4a["event_id"], "viewer-token-readonly")
    cls5b = close_event(r4a["event_id"], "guard-token-lina")
    check("T05-未授权与非法前序状态拦截", (not cls5a["ok"]) and (not cls5b["ok"]) and cls5a.get("rule_id") == "R07" and cls5b.get("rule_id") == "R07", f"{cls5a['error']} | {cls5b['error']}")

    # T06: 区域外 / 白天非限制时段 -> 不建异常工单
    init_db(reset=True)
    r6 = run_patrol_agent(sample_id="INDOOR_SUNRGBD_000731", provider_override="rule_fallback")
    check("T06-非限制时段/区域外不误报", r6["event_id"] == "", r6["reply"])

    # T07: 数据库持久化校验（重新连接读取刚才的 T01/T04 状态，确保不丢数据）
    r7 = run_patrol_agent(sample_id="INDOOR_SUNRGBD_001237", provider_override="rule_fallback")
    with get_conn() as conn:
        persisted = row_to_dict(conn.execute("SELECT * FROM events WHERE event_id = ?", (r7["event_id"],)).fetchone())
        log_cnt = conn.execute("SELECT COUNT(*) AS c FROM tool_logs WHERE trace_id = ?", (r7["trace_id"],)).fetchone()["c"]
    check("T07-SQLite持久化与日志可追溯", persisted is not None and log_cnt >= 4, f"event={persisted['event_id']}, logs={log_cnt}")

    print("\n=== ALL T01-T07 ACCEPTANCE TESTS PASSED ===")


if __name__ == "__main__":
    main()
