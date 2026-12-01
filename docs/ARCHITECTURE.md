# 人机摄协同巡检 Agent 系统架构设计（Architecture）

> 本文档面向深圳河套学院（SLAI）教学科研综合楼夜间巡检场景，完整梳理 **人—机—摄协同巡检 Agent** 的分层架构、有限状态机（FSM）、Tool Calling 编排协议、R01–R07 确定性护栏、Token 漏斗机制、多端 API 契约以及能力与数据边界。所有模块名、路由与规则均与仓库源码严格一致。

---

## 1. 核心设计哲学：双核解耦（LLM 编排 × 确定性硬防线）

在真实物理校园安防与设施巡检场景中，纯大模型（Pure LLM）智能体存在三类致命隐患：
1. **状态幻觉与越权关单**：大模型可能跳过现场复核步骤，直接将未核实的夜间异常标记为 `CLOSED`；
2. **并发资源竞争**：同时响应多路告警时，缺乏原子事务锁会导致同一台巡检机器人被重复派单或低电量强行出勤；
3. **视频流 Token 爆炸**：若将 32 路监控视频直接送入多模态大模型做 7×24 轮询，算力与 Token 成本不可控。

因此，本系统采用 **「LLM 语义编排中枢 + 确定性代码硬防线」双核解耦架构**：
- **LLM 负责“语义理解、工具编排与自然语言研判汇报”**（`app/agent.py` 基于 `google-genai` 原生 Function Calling，支持一键平滑降级至 `rule_fallback`）；
- **确定性代码负责“多模态感知、质量/几何门控、状态机守卫、资源原子锁与鉴权拦截”**（`app/vision.py`、`app/engine.py`、`rules.json`），所有硬性安全约束均由后端代码与 SQLite WAL 事务强制兜底，绝不依赖 Prompt 软约束。

![交互式 Agent 闭环架构白板](./images/agent-architecture.png)

---

## 2. 系统分层架构总览

```mermaid
flowchart TB
    subgraph L1["1. 多端交互与数字孪生层 (Presentation Layer)"]
        FE_DARK["指挥大屏 · 深色版<br/>GET / (webapp/)"]
        FE_LIGHT["指挥大屏 · 浅色晨光版<br/>GET /light (data-theme=light)"]
        FE_3D["Three.js GLB 3D 数字孪生<br/>R-01 第三人称跟随 & 车载 HUD"]
        FE_ARCH["交互式 Agent 架构白板<br/>GET /architecture"]
        FE_GUARD["保安手机手持端<br/>GET /guard (R07 授权核实)"]
    end

    subgraph L2["2. FastAPI 网关与实时通信层 (hetao-patrol-backend/app/server.py)"]
        API["REST API 路由群<br/>/api/dashboard/* · /api/agent/* · /api/guard/*"]
        WS["WebSocket 广播中枢<br/>WS /ws/monitor"]
        FRAME["轻量单帧流引擎<br/>GET /api/video/frame/{cam_id}"]
    end

    subgraph L3["3. Agent 编排中枢 (app/agent.py · PatrolAgentSession)"]
        ORCH["Gemini Native Function Calling<br/>(gemini-2.5-flash, T=0.1)"]
        FALLBACK["确定性工具链兜底<br/>(_run_deterministic_fallback)"]
        TOOLS["7 个受控标准工具<br/>get_latest_pair → detect_rgb_x → check_event_rules<br/>create_or_append_event → query_resources<br/>dispatch_task → mark_pending_dispatch"]
    end

    subgraph L4["4. 感知与确定性规则引擎 (Perception & Guardrails)"]
        VISION["ACSR RGB-X 多模态推理与门控 (app/vision.py)<br/>室内 RGB-D / 室外 RGB-T 双权重 + OpenCV 清晰度/亮度/多边形门控"]
        ENGINE["R01–R07 规则引擎与 FSM (app/engine.py)<br/>300s 去重 · 电量≥20% 占锁 · R06/R07 硬拦截"]
        VHUB["动态校园视频中枢 (app/video_engine.py)<br/>13+ 校园/室内/16-bit RGB-D 源 + Pillow 中文 OSD"]
    end

    subgraph L5["5. 数据存储与规则配置层 (Persistence & Policy)"]
        DB[("SQLite WAL 数据库 (patrol.db)<br/>events · tasks · resources · tool_logs")]
        RULES["热更新规则配置<br/>rules.json · RULES.md (R01–R07)"]
    end

    FE_DARK & FE_LIGHT & FE_3D & FE_ARCH & FE_GUARD <--> API
    FE_DARK & FE_LIGHT & FE_GUARD <--> WS
    FE_DARK & FE_LIGHT --> FRAME

    API --> ORCH
    ORCH -. 无Key/超时自动降级 .-> FALLBACK
    ORCH & FALLBACK --> TOOLS

    TOOLS --> VISION
    TOOLS --> ENGINE
    FRAME --> VHUB
    VISION --> VHUB

    ENGINE <--> DB
    API <--> DB
    ENGINE <--> RULES
```

### 关键工程优化亮点
- **规避浏览器 HTTP/1.1 并发连接池耗尽**：多路 `<img>` 长连接 MJPEG 流会占满浏览器同源 6 连接上限，导致 GLB 模型与弹窗请求卡死。系统新增单帧 JPEG 轮询接口 `GET /api/video/frame/{camera_id}` 与前端 `attachLiveFrameLoop`，在不阻塞控制信令与 3D 渲染的前提下实现 4 路流畅实时上墙。
- **Pillow 中文 OSD 渲染**：使用微软雅黑字体（`msyhbd.ttc`）替代 OpenCV `cv2.putText`，根除中文摄像头标签乱码（`???`）问题。
- **单实例共享 3D 渲染上下文**：首页中央 3D 视口与全屏「数字孪生」工作台复用同一 Three.js GLB 实例（`webapp/js/three-view.js`），支持深/浅色光照主题无缝切换（`setTheme('light'|'dark')`）、楼层分层拆解（F1–F6）与 R-01 室内第三人称/车载第一视角平滑跟随。

---

## 3. 事件有限状态机（FSM）生命周期

后端 `app/engine.py` 通过 `VALID_TRANSITIONS` 强制约束所有事件状态流转，任何非法跳转或越权操作均会被直接拦截并写入 `tool_logs` 审计表：

```mermaid
stateDiagram-v2
    [*] --> LOG_ONLY: R02 未触发 (非夜间/区域外)
    LOG_ONLY --> [*]

    [*] --> PENDING_EVIDENCE: R01/R06 触发 (辅模态缺失/模糊/边界模糊)
    [*] --> PENDING_REVIEW: R01 通过 + R02 触发 (夜间限制区行人)

    PENDING_REVIEW --> VERIFYING: R04 派机器人 / R05 改派保安 (原子锁 BUSY)
    PENDING_REVIEW --> PENDING_DISPATCH: R05 机器人与保安均不可用
    PENDING_REVIEW --> PENDING_EVIDENCE: 复核发现证据不足

    PENDING_EVIDENCE --> VERIFYING: R04/R05 派发近景补证或人工复核
    PENDING_EVIDENCE --> PENDING_CLOSE: 补齐双模态证据并完成现场核实

    PENDING_DISPATCH --> VERIFYING: 资源恢复空闲后重新派单
    PENDING_DISPATCH --> PENDING_EVIDENCE: 补充异常证据

    VERIFYING --> PENDING_CLOSE: 机器人回传近景证据 / 保安提交现场核实结果
    VERIFYING --> PENDING_DISPATCH: 执行中途失败/拒单需重派
    VERIFYING --> PENDING_EVIDENCE: 近景画面仍不清晰需二次补证

    PENDING_CLOSE --> CLOSED: R07 校验通过 (授权保安 + 非空核实意见)
    PENDING_CLOSE --> VERIFYING: 核实存疑退回重新查验

    CLOSED --> [*]
```

---

## 4. 端到端人—机—摄闭环时序

```mermaid
sequenceDiagram
    autonumber
    participant CAM as 固定摄像头 / 3D 触发
    participant AGENT as Agent 编排中枢 (Gemini / Fallback)
    participant VIS as ACSR 感知与 R01/R02 门控
    participant ENG as 确定性引擎 & SQLite WAL
    participant BOT as 巡检机器人 R-01
    participant GUARD as 授权保安 (/guard 手机端)
    participant UI as 指挥大屏 (/ & /light)

    CAM->>AGENT: 触发巡检请求 (POST /api/agent/inspect)
    AGENT->>VIS: 1. tool_get_latest_pair() 获取 RGB + Depth/IR 双模态帧
    AGENT->>VIS: 2. tool_detect_rgb_x() 执行双模态推理 + 质量/几何门控
    VIS-->>AGENT: 返回结构化检测框、置信度、质量门控与边界标志
    AGENT->>ENG: 3. tool_check_event_rules() 执行 R01/R02/R03/R06 裁决
    ENG-->>AGENT: 返回规则命中集与推荐初始状态
    AGENT->>ENG: 4. tool_create_or_append_event() 建单或 R03 去重追加证据
    AGENT->>ENG: 5. tool_query_resources(floor) 查询可用机器人(≥20%)与保安
    AGENT->>ENG: 6. tool_dispatch_task() 按 R04 优先派机器人 / R05 改派保安
    ENG->>ENG: 事务锁置资源为 BUSY，状态迁移至 VERIFYING
    ENG-->>UI: WebSocket 广播新告警与机器人轨迹
    ENG->>BOT: 下发近景补证点位 (WP-F3-R02-DOOR)
    BOT->>ENG: 回传近景 RGB-D 复核证据 (POST /api/robot/report)，释放锁
    ENG-->>GUARD: 推送待核实工单至保安手机端 (/guard)
    GUARD->>ENG: 提交现场核实意见并申请关单 (POST /api/guard/action)
    ENG->>ENG: 执行 R06/R07 硬校验（身份鉴权 + 证据完整 + 非空意见）
    ENG-->>UI: 事件闭环 CLOSED，全链路 tool_logs 落盘可审计
```

---

## 5. Agent 标准工具清单（Tool Calling Inventory）

`hetao-patrol-backend/app/agent.py` 中的 `PatrolAgentSession` 将底层能力封装为 **7 个严格类型化工具**，供 Gemini 原生 Function Calling 与 `rule_fallback` 共用，每次调用均生成唯一 `trace_id` 并记录 `before_state / after_state / rule_ids` 至 SQLite `tool_logs`：

| 序号 | 工具函数 | 核心职责 | 绑定规则 | 状态/数据库副作用 |
| :---: | :--- | :--- | :---: | :--- |
| 1 | `tool_get_latest_pair(sample_id)` | 获取目标点位最新 RGB + Depth/IR 双模态配对帧及元数据 | R01 | 无（只读拉取，支持前端上传覆盖） |
| 2 | `tool_detect_rgb_x(zone_id)` | 调用 ACSR（或回放/YOLO 适配层）执行检测，并做亮度/模糊度/多边形越界几何计算 | R01, R02, R06 | 生成可视化叠加证据图并落盘 `data/evidence/` |
| 3 | `tool_check_event_rules()` | 纯代码执行夜间时段、区域越界、300s 窗口去重与质量完整性裁决 | R01, R02, R03, R06 | 无（只读查询未关闭事件窗口） |
| 4 | `tool_create_or_append_event(summary)` | 创建新事件或按 R03 关联同区域未关闭事件追加证据 | R02, R03, R06 | 写入 `events` 表，状态置为 `PENDING_REVIEW` 或 `PENDING_EVIDENCE` |
| 5 | `tool_query_resources(floor)` | 查询在线、空闲且电量 ≥ 20% 的巡检机器人与空闲值班保安 | R04, R05 | 无（实时过滤不可用原因供 Agent 决策解释） |
| 6 | `tool_dispatch_task(event_id, resource_id, task_type, note)` | 原子锁定目标机器人或保安，派发近景复核/人工处置任务 | R04, R05 | 写入 `tasks` 表，资源置 `BUSY`，事件迁至 `VERIFYING` |
| 7 | `tool_mark_pending_dispatch(event_id, reason)` | 机器人与保安均不可用时，挂起事件并向值班负责人告警 | R05 | 事件迁至 `PENDING_DISPATCH` |

---

## 6. R01–R07 确定性安全护栏矩阵

配置参数持久化在 `hetao-patrol-backend/rules.json`，业务语义定义于 `RULES.md`，支持通过系统设置页动态调整阈值（夜间起止时间、去重窗口、机器人最低电量）：

| 规则编号 | 业务约束定义 | 执行层级 | 触发后的硬拦截/处理结果 |
| :---: | :--- | :--- | :--- |
| **R01** | 双模态输入（RGB + Depth/IR）可读性、亮度与辅助通道方差门控 | `app/vision.py` | 缺失或损坏时拒绝自动定性，强制进入 `PENDING_EVIDENCE` |
| **R02** | 目标检测框底边中心落入限制区多边形，且处于夜间时段（默认 `22:00–06:00`） | `vision.py` + `engine.py` | 区域外/白天仅记日志不建单；落入 `0.04` 边界模糊带强制标记复核 |
| **R03** | 同摄像头、同区域在 `300s` 窗口内存在未关闭事件 | `app/engine.py` | 自动关联原 `event_id` 并追加证据，严禁重复派单 |
| **R04** | 优先调度在线、空闲且电量 `≥ 20%` 的巡检机器人前往预设点位补证 | `agent.py` + SQLite 事务锁 | 原子锁定机器人为 `BUSY`，避免并发抢占 |
| **R05** | 机器人离线/忙碌/低电量时自动改派在线空闲保安 | `agent.py` + `engine.py` | 自动改派保安；人机全忙则置 `PENDING_DISPATCH` 提醒值班长 |
| **R06** | 证据不足、辅模态缺失或边界模糊时，严禁自动结案 | `engine.py` FSM 守卫 | 强制要求补证或人工现场复核，阻断自动归档 |
| **R07** | 关闭事件必须同时满足：① 授权保安身份；② 非空现场核实意见；③ 处于 `PENDING_CLOSE` | `server.py` + `engine.py` | 越权或空意见请求被硬拦截并记录审计日志，原状态保持不变 |

> 自动化验收脚本 `hetao-patrol-backend/scripts/test_acceptance.py` 完整覆盖 **T01–T07** 七类端到端闭环与负面拦截用例。

---

## 7. 关键工程与架构设计权衡

### 7.1 Token 成本漏斗模型（Edge-to-Cloud Funnel）

针对「大规模校园接入多路监控后，Agent 大脑是否会产生高额 Token 费用」的工程关切，本架构采用 **三级漏斗过滤** 控制大模型调用频次与上下文体量：

```mermaid
flowchart LR
    A["Level 0 · 全天候视频流<br/>32 路固定摄像头 + 2 台机器人<br/>(0 LLM Token)"] -->|"端/边侧轻量 ACSR RGB-X 感知"| B["Level 1 · 确定性规则初筛<br/>R01 质量门控 + R02 时空越界 + R03 300s 去重<br/>过滤 >99% 正常与重复帧 (0 LLM Token)"]
    B -->|"仅极少数真实异常事件"| C["Level 2 · Agent 编排中枢<br/>仅输入结构化 JSON 摘要 (~数百 Token/事件)<br/>不传原始视频流，支持 rule_fallback 零 Token 兜底"]
```

- **不以原始视频喂给 LLM**：视觉感知完全由本地轻量化 ACSR（RGB-D / RGB-T）模型与 OpenCV 几何规则完成，LLM 仅处理压缩后的结构化检测摘要与资源状态 JSON；
- **事件驱动稀疏唤醒**：正常巡检时段与重复告警在 R02/R03 层直接消化，夜间单栋楼真实触发 Agent 编排的异常事件仅个位数至数十次，单日 Token 开销极低；
- **零 Token 安全降级**：当离线部署、API 配额耗尽或超时（`LLM_TIMEOUT_SEC`）时，自动切换至完全同构的 `_run_deterministic_fallback` 工具链路，保障安防业务 100% 不中断。

### 7.2 为什么是「人—机—摄协同」而非「全量布设固定摄像头」？

1. **物理遮挡与三维盲区**：科研综合楼内存在大量实验台、机柜、转角与玻璃反光区，固定顶装摄像头存在天然视场死角；巡检机器人可动态机动至目标近景（如 `WP-F3-R02-DOOR`）改变观测视角与焦距，获取高置信度近景 RGB-D/IR 补证画面。
2. **经济性与运维边界**：为了消灭最后 10% 的角落盲区而将固定摄像头密度翻倍，会带来指数级上升的布线、供电、存储与运维成本；采用「固定摄像头覆盖主通道粗筛 + 少量移动机器人按需补盲与移动巡检」具备最优 ROI。
3. **隐私合规与科研区友好**：实验室工位、研讨室等敏感科研区域不宜 24 小时密布高分辨率固定探头；夜间巡检机器人仅在非工作时段触发事件后抵近核查，更好兼顾隐私保护。
4. **物理威慑与人类责任闭环**：机器人具备现场声光提醒与物理存在威慑能力，同时最终定性与关单严格由授权值班保安（R07）承担法律与管理责任，形成可靠的人在回路（Human-in-the-Loop）闭环。

---

## 8. 核心 API 与 WebSocket 接口契约

| 分组 | 方法与路径 | 功能说明 |
| :--- | :--- | :--- |
| **多端页面** | `GET /` · `GET /light` | 深色指挥中心版 / 浅色晨光建筑版（HTTP 200 注入 `data-theme="light"`） |
| **多端页面** | `GET /architecture` · `GET /guard` · `GET /debug` | 交互式架构白板 / 保安手机端 / 后端联调控制台 |
| **实时推送** | `WS /ws/monitor` | 局域网全端实时状态广播（告警、派单、机器人回传、关单） |
| **动态视频** | `GET /api/video/frame/{camera_id}` · `GET /api/video/stream/{camera_id}` | 单帧高清 JPEG 轮询（推荐，无连接池阻塞）/ MJPEG 流 |
| **动态视频** | `GET /api/video/sources` · `POST /api/cameras/{camera_id}/source` · `mode` | 查询/热切换 13+ 校园多模态视频源及 RGB / IR / 融合显示模式 |
| **大屏快照** | `GET /api/dashboard/overview` · `GET /api/state` · `GET /api/health` | 统一大屏概览（含中文语义化时间轴）、底层数据库全量快照、运行健康检查 |
| **资产查询** | `GET /api/buildings` · `/api/cameras` · `/api/patrol/personnel` · `/api/patrol/robots` · `/api/events` | 楼宇/摄像头/保安/机器人/事件列表标准接口 |
| **Agent 编排** | `POST /api/agent/inspect` · `POST /api/acsr/robot_view_infer` | 触发完整 Agent 闭环研判调度 / 触发 R-01 室内车载视角 ACSR 实测推理 |
| **人机协同** | `POST /api/tasks/dispatch` · `POST /api/robot/report` · `POST /api/guard/action` | 手动派单 / 机器人近景回传释放锁 / 保安接单与 R07 授权关单 |
| **演示与配置** | `POST /api/sim/resource` · `POST /api/settings/rules` · `POST /api/sim/reset` · `POST /api/test/gemini_ping` | 注入机器人离线/低电量故障、动态修改 R01–R07 规则、重置环境、测试 Gemini 连通性 |

---

## 9. 能力边界与数据来源说明

为保持科研与工程透明度，演示与部署中需明确以下边界：
- **三维建筑与房间映射**：`webapp/assets/hetau_teaching_building.glb` 参照深圳河套学院教学科研综合楼外立面体量与「回」字形中庭结构构建（地上 6 层 + B1），内部房间编号与平面布局为教学演示示意（非真实建筑施工图纸）。
- **多模态感知与数据集来源**：
  - 室内/室外公开学术基准：SUN RGB-D、NYU Depth v2（16-bit 深度）、TUM RGB-D、LLVIP（夜间 RGB-T）；
  - 校园动态实景：采用 CC BY-SA 4.0 开源高校实景游览片段及学院公开宣传画面（仅作校园实景视觉演示，不宣称为真实实时接入的校园内网安防流）；
  - 推理模式透明标注：支持 `acsr_online`（挂载 ACSR 权重在线推理）、`yolo_live` 与 `replay_indoor`（无权重时自动回放并由 OpenCV 实时计算质量/几何门控，界面明确标注当前运行模式，不虚标指标）。
- **机器人与保安终端**：机器人位姿与移动轨迹为三维数字孪生模拟驱动（非真机 ROS/SLAM 下发），保安手机端（`/guard`）为真实局域网多端 HTTP+WebSocket 联动终端。
