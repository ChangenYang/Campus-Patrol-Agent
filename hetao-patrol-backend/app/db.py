import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import Any

from app.config import DB_PATH


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


@contextmanager
def get_conn():
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,          -- guard | duty_officer | viewer
    token TEXT UNIQUE NOT NULL,
    resource_id TEXT
);

CREATE TABLE IF NOT EXISTS resources (
    resource_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    resource_type TEXT NOT NULL, -- robot | guard | camera
    floor TEXT NOT NULL,
    location TEXT NOT NULL,
    online INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'IDLE', -- IDLE | BUSY | OFFLINE
    battery INTEGER DEFAULT 100,
    extra_json TEXT DEFAULT '{}',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    event_id TEXT PRIMARY KEY,
    camera_id TEXT NOT NULL,
    zone_id TEXT NOT NULL,
    floor TEXT NOT NULL,
    trigger_time TEXT NOT NULL,
    sim_time TEXT NOT NULL,
    status TEXT NOT NULL, -- PENDING_REVIEW | VERIFYING | PENDING_DISPATCH | PENDING_EVIDENCE | PENDING_CLOSE | CLOSED
    inference_mode TEXT NOT NULL,
    data_mode TEXT NOT NULL,
    rule_ids_json TEXT DEFAULT '[]',
    summary TEXT DEFAULT '',
    evidence_json TEXT DEFAULT '[]',
    evidence_complete INTEGER NOT NULL DEFAULT 1,
    guard_id TEXT DEFAULT '',
    guard_comment TEXT DEFAULT '',
    closed_by TEXT DEFAULT '',
    closed_at TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    task_type TEXT NOT NULL, -- ROBOT_VERIFY | GUARD_HANDLE | MANUAL_REVIEW
    assignee_id TEXT NOT NULL,
    assignee_name TEXT NOT NULL,
    target_waypoint TEXT NOT NULL,
    status TEXT NOT NULL,    -- ASSIGNED | IN_PROGRESS | COMPLETED | REJECTED | FAILED
    note TEXT DEFAULT '',
    reject_reason TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(event_id) REFERENCES events(event_id)
);

CREATE TABLE IF NOT EXISTS tool_logs (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    trace_id TEXT NOT NULL,
    event_id TEXT DEFAULT '',
    actor TEXT NOT NULL,     -- agent | system | robot | guard
    tool_name TEXT NOT NULL,
    input_summary TEXT NOT NULL,
    output_summary TEXT NOT NULL,
    success INTEGER NOT NULL DEFAULT 1,
    error_msg TEXT DEFAULT '',
    rule_ids_json TEXT DEFAULT '[]',
    before_state TEXT DEFAULT '',
    after_state TEXT DEFAULT '',
    created_at TEXT NOT NULL
);
"""


def init_db(reset: bool = False) -> None:
    with get_conn() as conn:
        if reset:
            conn.executescript(
                """
                DROP TABLE IF EXISTS tool_logs;
                DROP TABLE IF EXISTS tasks;
                DROP TABLE IF EXISTS events;
                DROP TABLE IF EXISTS resources;
                DROP TABLE IF EXISTS users;
                """
            )
        conn.executescript(SCHEMA_SQL)

        existing = conn.execute("SELECT COUNT(*) AS c FROM resources").fetchone()["c"]
        if existing == 0:
            ts = now_iso()
            users = [
                ("G-01", "张明（巡检组长）", "guard", "guard-token-zhangming", "G-01"),
                ("G-02", "李娜（F3值班保安）", "guard", "guard-token-lina", "G-02"),
                ("G-03", "王宇（F5值班保安）", "guard", "guard-token-wangyu", "G-03"),
                ("V-01", "访客/未授权查看员", "viewer", "viewer-token-readonly", None),
            ]
            conn.executemany(
                "INSERT INTO users(user_id, name, role, token, resource_id) VALUES (?, ?, ?, ?, ?)",
                users,
            )

            resources = [
                ("C01-F1-HALL", "F1 大厅监控", "camera", "F1", "F1-大厅", 1, "IDLE", 100, json.dumps({"modality": "RGB-D"}), ts),
                ("C08-F3-CORR", "F3 走廊监控", "camera", "F3", "F3-走廊", 1, "IDLE", 100, json.dumps({"modality": "RGB-D"}), ts),
                ("C12-F3-R02", "F3 实验室 R02 监控", "camera", "F3", "F03-R02", 1, "IDLE", 100, json.dumps({"modality": "RGB-D/IR", "zone_id": "F03-R02"}), ts),
                ("C18-F4-LAB", "F4 实验区监控", "camera", "F4", "F04-LAB", 1, "IDLE", 100, json.dumps({"modality": "RGB-D/IR", "zone_id": "F04-LAB"}), ts),
                ("R-01", "智能巡检机器人 R-01", "robot", "F3", "F3-巡检站", 1, "IDLE", 82, json.dumps({"sensors": ["RGB", "Depth", "Thermal"]}), ts),
                ("R-02", "智能巡检机器人 R-02", "robot", "F4", "F4-巡检站", 1, "BUSY", 67, json.dumps({"sensors": ["RGB", "Depth"]}), ts),
                ("G-01", "张明", "guard", "F4", "F4-值班点", 1, "IDLE", 100, json.dumps({"title": "巡检组长"}), ts),
                ("G-02", "李娜", "guard", "F3", "F3-值班点", 1, "IDLE", 100, json.dumps({"title": "巡检员"}), ts),
                ("G-03", "王宇", "guard", "F5", "F5-值班点", 1, "BUSY", 100, json.dumps({"title": "巡检员"}), ts),
            ]
            conn.executemany(
                """
                INSERT INTO resources(resource_id, name, resource_type, floor, location, online, status, battery, extra_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                resources,
            )


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    for k in ("extra_json", "rule_ids_json", "evidence_json"):
        if k in d and isinstance(d[k], str):
            try:
                d[k.replace("_json", "")] = json.loads(d[k])
            except Exception:
                d[k.replace("_json", "")] = [] if k != "extra_json" else {}
    return d
