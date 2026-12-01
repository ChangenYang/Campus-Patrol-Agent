# 河套学院人机摄协同巡检智能体 · 后端服务与联调台

面向深圳河套学院教学科研综合楼夜间巡检场景，基于 **FastAPI + SQLite + OpenCV 质量/几何门控 + ACSR 多模态检测挂载层 + Gemini 原生 Tool Calling**，支持**本地部署、局域网多端实时协同**。

## 1. 快速启动（局域网演示）

> 完整项目总览、实机效果图与 Agent 架构白皮书请参阅根目录 [`../README.md`](../README.md) 与 [`../docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)。

```powershell
cd hetao-patrol-backend
copy .env.example .env
# 编辑 .env，填入 GEMINI_API_KEY（不填也可使用规则兜底测试全链路）

.\.venv\Scripts\uvicorn.exe app.server:app --host 0.0.0.0 --port 8000
```

启动后，同一局域网设备可直接访问：
- 深色指挥中心大屏：`http://<本机局域网IP>:8000/`
- 浅色晨光建筑大屏：`http://<本机局域网IP>:8000/light`
- 交互式 Agent 架构白板：`http://<本机局域网IP>:8000/architecture`
- 保安手机手持处置端：`http://<本机局域网IP>:8000/guard`
- 后端测试与联调网页端：`http://<本机局域网IP>:8000/debug`
- 自动生成的 OpenAPI 接口文档：`http://<本机局域网IP>:8000/docs`

## 2. ACSR 检测源码与权重挂载说明

当前系统已预留完整的在线推理适配器（`app/vision.py`）：
1. 默认已对接本机室内 RGB-D 数据资产（**SUN RGB-D** 与 **NYU Depth v2**，非 LLVIP 室外场景），也可运行 `.\.venv\Scripts\python.exe scripts\fetch_tum_walking.py` 拉取 **TUM RGB-D 室内动态行人走动序列**。
2. 当你从集群取回 **ACSR 源码仓库** 与 **室内 RGB-D/RGB-IR `best.pt` 权重**后：
   - 将权重放到 `acsr_weights/best.pt`；
   - 在 `.env` 中设置：
     ```env
     INFERENCE_MODE=acsr_online
     ACSR_REPO_PATH=D:\path\to\your\MutilModel_236367546
     ACSR_WEIGHT_PATH=acsr_weights/best.pt
     ```
   - 在 `.venv` 中按 ACSR 仓库要求安装对应版本 `torch` 与依赖即可切换为在线推理（未就绪前界面会自动标注回放模式，不虚标）。

## 3. Gemini 测试与 T01–T07 验收测试

```powershell
# 1) 独立测试 Gemini 原生 Function Calling
.\.venv\Scripts\python.exe scripts\test_gemini.py

# 2) 运行 T01-T07 业务闭环与安全拦截验收测试
.\.venv\Scripts\python.exe scripts\test_acceptance.py
```

## 4. 供后续大屏前端对接的核心接口契约

| 接口 | 方法 | 作用 |
| :--- | :--- | :--- |
| `/api/state` | `GET` | 指挥大屏单一数据源快照（统计、F1–F6 状态、资源电量/位置、事件、任务、工具日志） |
| `/api/samples` | `GET` | 室内多模态样例列表及 RGB/Depth/Heatmap 图片 URL |
| `/api/agent/inspect` | `POST` | 触发 Gemini / 规则引擎执行完整巡检研判与调度闭环 |
| `/api/agent/inspect_upload` | `POST` | 现场上传任意 RGB / 辅助模态图片实测 |
| `/api/robot/report` | `POST` | 模拟巡检机器人到场回传近景证据并释放资源 |
| `/api/guard/action` | `POST` | 保安接单、拒单、提交核实意见、授权结案（含 R06/R07 后端硬拦截） |
| `/api/sim/resource` | `POST` | 现场演示条件注入：切换机器人/保安离线、忙碌、低电量（<20%） |
| `/api/test/gemini_ping` | `POST` | 一键检测 Gemini API 连通性 |
