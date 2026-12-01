<div align="center">

<img src="webapp/assets/img/slai_logo_color.png" alt="Campus Patrol Agent · SLAI" height="56" />

# Campus-Patrol-Agent

### 人机摄协同巡检 Agent · Human–Robot–Camera Collaborative Inspection Agent

**LLM Tool-Calling Orchestration × Deterministic R01–R07 Guardrails & FSM × ACSR Multimodal Vision × 3D Digital Twin**

[![Author](https://img.shields.io/badge/Author-ChangenYang-111827?logo=github)](https://github.com/ChangenYang)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Agent](https://img.shields.io/badge/Agent-Gemini%20Tool%20Calling%20%2B%20FSM-4285F4?logo=google&logoColor=white)](docs/ARCHITECTURE.md)
[![Three.js](https://img.shields.io/badge/3D%20Twin-Three.js%20GLB-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)

[Agent 架构白皮书](docs/ARCHITECTURE.md) · [核心闭环与护栏](#-二agent-双核架构与核心闭环) · [实机效果图](#-三实机运行效果图) · [5 分钟快速启动](#-四5-分钟快速启动) · [T01–T07 自动化验收](#-六自动化验收测试t01t07)

</div>

---

## 一、项目定位：为什么是「双核解耦」的物理世界巡检 Agent？

**Campus-Patrol-Agent** 是一套面向智慧校园教学科研综合楼夜间安防与实验室巡检场景构建的 **人—机—摄协同多模态智能体（Agent）全栈开源实现**。

在真实的物理空间巡检场景中，纯大模型（Pure LLM）智能体难以直接落地——可能出现**越权自动关单幻觉**、**并发抢占机器人资源**以及**32 路视频流直喂大模型导致的 Token 成本爆炸**。因此，本项目以 **Agent 工程架构**为核心，采用 **「LLM 语义编排中枢 × 确定性代码硬防线」双核解耦设计**：

| 架构维度 | 核心设计 | 工程价值 |
| :--- | :--- | :--- |
| **双核解耦编排** | **Gemini 原生 Function Calling** 编排 7 个标准工具 + 后端 **R01–R07 确定性规则/FSM** 硬拦截 | 大模型专注理解与编排；质量门控、几何越界、电量锁与授权关单 100% 由确定性代码与 SQLite WAL 事务兜底 |
| **三级 Token 漏斗** | 端/边侧 **ACSR RGB-D / RGB-T 多模态感知** + R01–R03 规则过滤 >99% 正常与重复帧 | 仅在真实夜间异常触发时向 LLM 发送结构化 JSON 摘要（不喂逐帧视频流）；无 Key/断网自动降级零 Token 同构工具链 `rule_fallback` |
| **人—机—摄协同闭环** | 固定摄像头广域粗筛 → 巡检机器人（R-01）机动抵近近景 RGB-D 补证 → 授权保安手机端（`/guard`）核实关单 | 兼顾三维盲区主动取证、科研区隐私边界、部署 ROI 与人类责任闭环（Human-in-the-Loop） |
| **交互式可观测性** | 内置 **`/architecture` 交互式架构白板** + **深/浅双主题 Three.js 3D 数字孪生大屏** + 全链路 `trace_id` 审计日志 | 每一次工具调用、状态跃迁与拦截原因实时可视化并落盘 SQLite `tool_logs` |

---

## 二、Agent 双核架构与核心闭环

> 完整的 5 层系统架构、6 状态 FSM、7 个 Tool Calling 接口签名、Token 漏斗测算、人—机—摄混合架构对比论证及完整 API 契约，请深入阅读 [**`docs/ARCHITECTURE.md`**](docs/ARCHITECTURE.md)。

```mermaid
flowchart LR
    S1["1. 感知与 3D 触发<br/>固定摄像头 / R-01 夜巡"] --> S2["2. ACSR 视觉与门控<br/>RGB-D / RGB-T + R01 质量"]
    S2 --> S3["3. 确定性规则裁决<br/>R02 夜间越界 · R03 300s 去重"]
    S3 --> S4["4. 事务占锁与调度<br/>R04 机器人≥20% · R05 改派保安"]
    S4 --> S5["5. 人机协同处置<br/>R-01 近景补证 → 保安 /guard 核实"]
    S5 --> S6["6. R06/R07 校验归档<br/>授权关单 + WS 广播 + tool_logs"]
    S6 -. 闭环反馈 .-> S1

    LLM(("Agent 编排中枢<br/>Gemini Tool Calling<br/>/ rule_fallback")) -. 编排 7 个受控工具 .-> S2 & S3 & S4
    GUARD["确定性硬防线 (Code + SQLite WAL)<br/>R01–R07 · 原子锁 · 严禁越权自动结案"] --- S3 & S4 & S6
```

### Agent 注册的 7 个标准工具（`hetao-patrol-backend/app/agent.py`）
1. `tool_get_latest_pair` — 拉取目标点位 RGB + Depth/IR 双模态帧及元数据
2. `tool_detect_rgb_x` — 执行 ACSR 双模态推理（或室内门控回放）+ OpenCV 亮度/清晰度/多边形几何计算
3. `tool_check_event_rules` — 纯代码执行 R01 质量、R02 夜间越界、R03 300s 去重与 R06 证据完整性裁决
4. `tool_create_or_append_event` — 创建新异常事件或按 R03 合并追加证据，严禁重复派单
5. `tool_query_resources` — 实时查询在线、空闲且电量 `≥ 20%` 的巡检机器人与空闲值班保安
6. `tool_dispatch_task` — 原子锁定资源（`BUSY`），按 R04 优先派发机器人，不可用时按 R05 自动改派保安
7. `tool_mark_pending_dispatch` — 人机均不可用时挂起为 `PENDING_DISPATCH` 并向值班长告警

### R01–R07 确定性安全护栏速览（`hetao-patrol-backend/RULES.md`）
- **R01 质量门控**：RGB + 辅助模态缺失或模糊时拒绝自动定性，强制进入 `PENDING_EVIDENCE`；
- **R02 时空越界**：仅在夜间限制时段（默认 `22:00–06:00`）且检测框底边中心落入限制多边形内才建单；边界模糊带强制复核；
- **R03 窗口去重**：`300s` 内同点位未关闭事件仅追加证据，不重复派单；
- **R04 机器人优先与占锁**：优先调度电量 `≥ 20%` 的空闲机器人，SQLite 事务原子占锁防竞态；
- **R05 自动降级**：机器人离线/忙碌/低电量时自动改派空闲保安，全忙则挂起待处理；
- **R06 禁自动结案**：证据不足或辅模态缺失时，后端 FSM 强制阻断自动结案；
- **R07 授权关单**：必须同时满足「授权保安身份 + 非空现场核实意见 + 前序状态为 `PENDING_CLOSE`」，否则硬拦截并记入审计日志。

---

## 三、实机运行效果图

### 1. 交互式 Agent 架构白板 & 3D 数字孪生分层拆解

| 交互式 Agent 闭环架构白板（`/architecture`） | 全屏 3D 数字孪生 · 六层分层拆解 |
| :---: | :---: |
| ![交互式 Agent 架构白板](docs/images/agent-architecture.png) | ![全屏 3D 数字孪生分层拆解](docs/images/digital-twin-3d.png) |
| 6 步人机摄闭环动态推演（T01–T05）、LLM vs 确定性边界剖析与 SQLite 实时轨迹监控 | 真实 GLB 六层综合楼（439 网格 / 94k 三角面），支持 F1–F6 独立高亮、拆解与点位直达 |

### 2. 深色夜间指挥版 vs 浅色晨光建筑版（顶栏一键切换）

| 深色夜间指挥版（`/`） | 浅色晨光建筑版（`/light`） |
| :---: | :---: |
| ![深色指挥中心大屏](docs/images/dashboard-dark.png) | ![浅色晨光建筑大屏](docs/images/dashboard-light.png) |
| 夜间值班指挥中心：深空暗色主题 + 4 路动态校园监控 + AI 融合研判 + 中文事件时间轴 | 日间展示模式：浅色日光主题 + 彩色校徽 + 同步日光 3D 建筑光照 |

### 3. R-01 室内夜巡跟随 HUD & 实时多模态监控墙

| R-01 室内第三人称跟随 & 车载 RGB-D HUD | 实时多模态监控墙（4 路实景上墙） |
| :---: | :---: |
| ![R-01 室内跟随与车载 HUD](docs/images/robot-follow-hud.png) | ![实时多模态监控墙](docs/images/monitor-wall.png) |
| 跟随 F3 夜巡机器人 R-01，叠加 16-bit 室内 RGB-D 走廊复核画面与一键触发 Agent 建单 | 单帧高频轮询防连接池阻塞 + 微软雅黑高清 OSD + RGB/红外/融合模式热切换 |

---

## 四、5 分钟快速启动

### 环境要求
- **Python 3.10+**（推荐 3.11）
- 支持 WebGL2 的现代浏览器（Chrome / Edge）

### 1. 克隆仓库并安装依赖

```bash
git clone https://github.com/ChangenYang/Campus-Patrol-Agent.git
cd Campus-Patrol-Agent/hetao-patrol-backend

python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\pip install -r requirements.txt
# macOS / Linux:
# source .venv/bin/activate && pip install -r requirements.txt
```

### 2. 配置环境变量（可选填入 Gemini API Key）

```bash
# Windows:
copy .env.example .env
# macOS / Linux:
# cp .env.example .env
```

> **零依赖开箱即用**：不填写 `GEMINI_API_KEY` 也不下载外部数据集，系统仍可直接启动——自动启用同构 `rule_fallback` 确定性引擎与内置高纹理室内 RGB-D 回退生成器，完整跑通 3D 大屏、Agent 闭环调度与保安手机端核实。

### 3. 启动一体化服务

```bash
# 在 hetao-patrol-backend 目录下执行：
.\.venv\Scripts\uvicorn app.server:app --host 0.0.0.0 --port 8000
```

Windows 用户也可直接双击 `hetao-patrol-backend/start_lan_demo.bat`。

### 4. 多端访问入口

| 终端 / 页面 | 本地地址 | 功能定位 |
| :--- | :--- | :--- |
| **交互式 Agent 架构白板** | `http://127.0.0.1:8000/architecture` | 6 步闭环动态推演、R01–R07 规则卡与 SQLite 实时轨迹 |
| **深色指挥中心大屏** | `http://127.0.0.1:8000/` | 3D 数字孪生 + 4 路动态监控 + AI 融合研判 + 中文事件时间轴 |
| **浅色晨光建筑版** | `http://127.0.0.1:8000/light` | 浅色日光主题大屏（也可在顶栏一键热切换 `浅色版 / 深色版`） |
| **保安手机手持端** | `http://<局域网IP>:8000/guard` | 局域网手机直连，接单提交现场核实意见并触发 R07 授权关单 |
| **后端联调控制台** | `http://127.0.0.1:8000/debug` | 故障注入（机器人离线/低电量）、规则调参、样例上传实测 |
| **OpenAPI 接口文档** | `http://127.0.0.1:8000/docs` | FastAPI 自动生成的交互式 Swagger 文档 |

---

## 五、仓库目录结构

```text
Campus-Patrol-Agent/
├─ LICENSE                        # MIT Open-Source License (Changen Yang)
├─ README.md                      # 项目总览、Agent 闭环说明与实机效果图集
├─ docs/
│  ├─ ARCHITECTURE.md             # Agent 系统架构白皮书（Mermaid 图、FSM、Tool 契约、Token 漏斗）
│  └─ images/                     # 6 张最新实机高清效果图
├─ hetao-patrol-backend/          # 【核心】人机摄协同巡检 Agent 后端（FastAPI + Gemini + R01–R07 + ACSR）
│  ├─ app/
│  │  ├─ agent.py                 # Gemini 原生 Tool Calling 编排中枢（7 工具）+ rule_fallback
│  │  ├─ engine.py                # R01–R07 确定性规则引擎、6 状态 FSM 守卫与 SQLite WAL 事务锁
│  │  ├─ vision.py                # ACSR 双权重推理适配层 + OpenCV 质量/多边形门控 + 零数据回退
│  │  ├─ video_engine.py          # 动态校园多模态视频中枢（13+ 源 + 单帧防阻塞 + Pillow 中文 OSD）
│  │  ├─ server.py                # FastAPI 网关、静态托管、REST API 与 WS /ws/monitor 广播
│  │  ├─ db.py                    # SQLite WAL 初始化与数据表模型
│  │  └─ config.py                # 环境变量驱动配置（零硬编码本机路径）
│  ├─ static/                     # architecture.html · guard.html · index.html(/debug)
│  ├─ scripts/                    # test_acceptance.py (T01–T07) · test_gemini.py · test_acsr_online.py
│  ├─ RULES.md / rules.json       # R01–R07 规则手册与热更新 JSON 配置
│  ├─ .env.example                # 环境变量配置模板
│  └─ requirements.txt            # Python 依赖清单
└─ webapp/                        # 【可视化】双主题 3D 数字孪生指挥大屏（1672×941 自适应）
   ├─ index.html                  # 主入口（深色指挥版 / 浅色晨光版）
   ├─ css/                        # base · cards · panels · scene · overlays · light
   ├─ js/                         # app · scene · three-view · pages · api · data · building · icons · ui
   ├─ assets/                     # 校徽素材、hetau_teaching_building.glb、building_manifest.json
   └─ vendor/three/               # 本地 Three.js（离线可用）
```

---

## 六、自动化验收测试（T01–T07）

无需配置外部数据集或 API Key，全新克隆即可运行完整端到端验收：

```bash
cd hetao-patrol-backend
.\.venv\Scripts\python.exe scripts\test_acceptance.py
```

验收覆盖以下 7 类核心闭环与安全拦截场景：
- **T01**：夜间限制区行人触发 → R04 原子锁定并派发机器人 R-01 → 近景回传释放锁 → 授权保安提交核实并合法关单；
- **T02**：机器人离线/低电量故障注入 → R05 自动降级改派空闲值班保安；
- **T03**：深度/红外辅助模态缺失 → R01/R06 强制停留 `PENDING_EVIDENCE` 并拦截自动结案；
- **T04**：`300s` 窗口内同区域重复上报 → R03 合并至原工单追加证据，零重复派单；
- **T05**：未授权身份或跳过 `PENDING_CLOSE` 尝试结案 → R07 后端硬拦截并保留原状态；
- **T06**：白天非限制时段/区域外人员 → R02 仅记录日志，不误建异常工单；
- **T07**：SQLite WAL 持久化与 `tool_logs` 全链路 `trace_id` 审计可追溯性验证。

---

## 七、可选扩展：挂载 ACSR 在线多模态权重与数据集

模型权重（`*.pt`）、虚拟环境（`.venv/`）、本地数据库（`patrol.db`）与大型数据集均已排除在 Git 之外。如需开启本地 GPU **ACSR 在线双模态推理**，在 `hetao-patrol-backend/.env` 中配置即可：

```env
INFERENCE_MODE=acsr_online
ACSR_REPO_PATH=/path/to/acsr_repo
ACSR_INDOOR_WEIGHT=acsr_weights/indoor_nyu_rgbd_best.pt
ACSR_OUTDOOR_WEIGHT=acsr_weights/outdoor_llvip_rgbt_best.pt
# 可选：挂载本地多模态数据集与校园实景包
REAL_SCENE_SAMPLES_DIR=data/real_scenes
LOCAL_SUN_RGBD_DIR=data/datasets/SUN_RGBD_N/single
LOCAL_NYU_RGBD_DIR=data/datasets/NYU_det19_N/single
LOCAL_LLVIP_DIR=data/datasets/LLVIP/single
```

---

## 八、能力边界与致谢

- **能力与数据透明边界**：
  - 三维综合楼 GLB 模型为参考建筑外立面与中庭体量构建的示意模型，楼层房间布局仅用于协同巡检演示，非真实施工图纸；
  - 监控与多模态演示素材来源于开源校园视频（CC BY-SA 4.0）、公开学术多模态数据集（SUN RGB-D / NYU Depth v2 / TUM RGB-D / LLVIP）及公开宣传图像，不涉及任何真实校园内网隐私流；
  - 未挂载 GPU/ACSR 权重时系统自动回退至门控回放模式并在界面如实标明；机器人位姿由数字孪生引擎驱动，保安手持端（`/guard`）为真实局域网多端联动。
- **作者与致谢**：
  - 主要作者与维护者：**Changen Yang ([@ChangenYang](https://github.com/ChangenYang))**
  - 感谢开源社区提供的 Three.js、FastAPI、Google GenAI SDK 及 SUN RGB-D / NYU Depth v2 / TUM RGB-D / LLVIP 等学术数据集支持。
