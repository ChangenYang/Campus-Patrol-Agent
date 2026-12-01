r"""
独立测试 Gemini 连通性与原生 Function Calling 调度闭环。
用法：
  1. 在 .env 中填入 GEMINI_API_KEY=...
  2. 运行: .\.venv\Scripts\python.exe scripts\test_gemini.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.agent import run_patrol_agent
from app.config import GEMINI_API_KEY, GEMINI_MODEL
from app.db import init_db


def main():
    print("=== Step 1: 检查 Gemini 环境配置 ===")
    print(f"Model: {GEMINI_MODEL}")
    print(f"GEMINI_API_KEY configured: {bool(GEMINI_API_KEY)}")
    if not GEMINI_API_KEY:
        print("提示：未检测到 GEMINI_API_KEY。请复制 .env.example 为 .env 并填入 GEMINI_API_KEY 后再运行在线 Gemini 测试。")
        print("下面将自动演示 rule_fallback 兜底闭环，验证工具层全部正常...")

    init_db(reset=True)
    res = run_patrol_agent(
        user_prompt="请检查 F3-R02 实验室最新室内双模态画面，按照夜间规则判断是否触发事件，并自动调度合适资源。",
        sample_id="INDOOR_SUNRGBD_001237",
        provider_override="gemini",
    )
    print("\n=== Step 2: Agent 执行结果 ===")
    print(f"Engine Used   : {res['engine_used']}")
    print(f"Trace ID      : {res['trace_id']}")
    print(f"Event ID      : {res['event_id']}")
    if res["fallback_reason"]:
        print(f"Fallback Note : {res['fallback_reason']}")
    print(f"Tools Called  : {[s['tool_name'] for s in res['steps']]}")
    print(f"Final Reply   :\n{res['reply']}")


if __name__ == "__main__":
    main()
