/* =====================================================================
   业务数据（演示数据，与后端接口 /api/* 字段对齐）
   事实对齐：深圳河套学院（Shenzhen Loop Area Institute, SLAI）
   ===================================================================== */

export const SITE = {
  collegeCn: '深圳河套学院',
  collegeEn: 'Shenzhen Loop Area Institute',
  collegeAbbr: 'SLAI',
  brand: '深圳河套学院人机摄协同巡检 Agent',
  brandShort: '人机摄协同巡检 Agent',
  brandEn: 'SLAI Human–Robot–Camera Collaborative Inspection Agent',
  buildingName: '深圳河套学院教学科研综合楼',
  buildingEn: 'Teaching & Research Complex · Shenzhen Loop Area Institute',
  address: '深圳市福田区保税区红棉道 6 号（原万乘储运大厦改造）',
  buildingMeta: '地下 1 层 / 地上 6 层 · 总建面约 9.3 万㎡ · “回”字形中央生态庭院',
  dataMode: '演示数据',
  sourceNote: '本页为深圳河套学院（SLAI）人机摄协同巡检 Agent 演示平台：监控画面接入公开教学楼实景视频（CC BY-SA 4.0）、官网实拍展示及真实室内 RGB-D 基准，房间布局为教学楼功能示意分区。'
};

/** 深圳河套学院教学科研综合楼 · 各楼层空间与五大科研中心演示映射 */
export const FLOOR_META = {
  F6: {
    shortZone: '科研协作',
    zone: '科研协作区',
    centers: '人工智能理论及系统中心 · 语言模型与人机交互中心'
  },
  F5: {
    shortZone: '办公研讨',
    zone: '教研办公区',
    centers: '社会科学智能中心 · 教研办公与学术会议空间'
  },
  F4: {
    shortZone: '交叉实验',
    zone: '交叉实验区',
    centers: '具身智能与计算机视觉中心 · 科学与工程智能中心'
  },
  F3: {
    shortZone: '教学研讨',
    zone: '教学研讨区',
    centers: '多功能智慧教室 · 教学实验室（F03-R02 示意）'
  },
  F2: {
    shortZone: '公共学习',
    zone: '公共学习区',
    centers: '共享学习空间 · 开放研讨区 · 学术展廊'
  },
  F1: {
    shortZone: '入口服务',
    zone: '大厅与中庭',
    centers: '红棉道主入口大厅 · 访客接待 · 中央生态庭院'
  },
  B1: {
    shortZone: '地下设备',
    zone: '车库与机房',
    centers: '地下一层车库 · 算力与机电保障用房'
  }
};

/** 统一补齐楼层展示字段（兼容离线演示与后端快照刷新） */
export function enrichFloors(list) {
  return (list || []).map(f => {
    const meta = FLOOR_META[f.id] || {};
    return {
      ...f,
      shortZone: meta.shortZone || f.zone || '',
      zone: meta.zone || f.zone || '',
      centers: meta.centers || ''
    };
  });
}

/** 楼层（F6 → F1） */
export const FLOORS = enrichFloors([
  { id: 'F6', src: 'F06', zone: '科研协作区', state: 'clear',    stateText: '正常', progress: 100, alerts: 0 },
  { id: 'F5', src: 'F05', zone: '教研办公区', state: 'clear',    stateText: '正常', progress: 100, alerts: 0 },
  { id: 'F4', src: 'F04', zone: '交叉实验区', state: 'warning',  stateText: '预警', progress: 85,  alerts: 1 },
  { id: 'F3', src: 'F03', zone: '教学研讨区', state: 'abnormal', stateText: '异常', progress: 78,  alerts: 2 },
  { id: 'F2', src: 'F02', zone: '公共学习区', state: 'clear',    stateText: '正常', progress: 100, alerts: 0 },
  { id: 'F1', src: 'F01', zone: '大厅与中庭', state: 'clear',    stateText: '正常', progress: 100, alerts: 0 }
]);

/** 巡检人员 */
export const PEOPLE = [
  {
    id: 'G-01', name: '张明', role: '巡检组长', floor: 'F4', floorSrc: 'F04',
    state: '巡检中', progress: 86, avatar: 'assets/img/avatar1.png',
    shift: '08:00 – 20:00', phone: '分机 8801', since: '13:40 开始本层巡检',
    lastCheck: '14:21:35', area: 'F4 交叉实验区东侧走廊', uploaded: 12, found: 1,
    route: ['一层大厅', '二层共享区', '四层交叉实验区'], status: 'online'
  },
  {
    id: 'G-02', name: '李娜', role: '巡检员', floor: 'F3', floorSrc: 'F03',
    state: '巡检中', progress: 78, avatar: 'assets/img/avatar2.png',
    shift: '08:00 – 20:00', phone: '分机 8802', since: '14:02 开始本层巡检',
    lastCheck: '14:25:02', area: 'F3 教学研讨区（F03-R02 附近）', uploaded: 17, found: 2,
    route: ['三层东侧', '三层教学研讨区', '三层西侧'], status: 'online'
  },
  {
    id: 'G-03', name: '王宇', role: '巡检员', floor: 'F5', floorSrc: 'F05',
    state: '已完成', progress: 100, avatar: 'assets/img/avatar3.png',
    shift: '08:00 – 20:00', phone: '分机 8803', since: '13:20 – 14:12 完成本层巡检',
    lastCheck: '14:12:08', area: 'F5 教研办公区（已复核）', uploaded: 21, found: 0,
    route: ['五层教研办公区', '五层学术会议室'], status: 'online'
  }
];

/** 巡检机器人 */
export const ROBOTS = [
  {
    id: 'R-01', model: '智能巡检机器人', floor: 'F3', floorSrc: 'F03',
    battery: 82, task: 'F3 教学研讨区复核', patrolState: '巡检中', state: '运行正常', busy: true,
    img: 'assets/img/robot1.png', speed: '0.8 m/s', lastReport: '14:27:41',
    taskId: 'WO-20250116-003', route: 'F3 中庭环廊 → F03-R02 → 东侧电梯厅',
    pose: { x: 24.0, y: -12.0, floor: 'F03' }
  },
  {
    id: 'R-02', model: '智能巡检机器人', floor: 'F4', floorSrc: 'F04',
    battery: 67, task: 'F4 交叉实验区例行巡检', patrolState: '巡检中', state: '运行正常', busy: true,
    img: 'assets/img/robot2.png', speed: '0.6 m/s', lastReport: '14:27:05',
    taskId: 'WO-20250116-002', route: 'F4 中庭环廊 → F04-R01 → 西侧楼梯间',
    pose: { x: -28.0, y: 34.45, floor: 'F04' }
  }
];

/** 摄像头（4 路在屏，另 28 路接入未上墙） */
export const CAMERAS = [
  {
    id: 'C01-F1-大厅', name: 'C01-F1-大厅', floor: 'F1', zone: '一层主入口大厅',
    photo: 'assets/img/cam1_photo.png', online: true, alarm: false, mode: 'RGB',
    quality: 'HD', fps: '25fps', updated: '14:28:36', position: '红棉道主入口内侧',
    note: '固定摄像头 · 可见光'
  },
  {
    id: 'C08-F3-走廊', name: 'C08-F3-走廊', floor: 'F3', zone: '三层中庭东侧环廊',
    photo: 'assets/img/cam2_photo.png', online: true, alarm: false, mode: 'RGB',
    quality: 'HD', fps: '25fps', updated: '14:28:35', position: '三层走廊吊顶',
    note: '固定摄像头 · 可见光'
  },
  {
    id: 'C12-F3-R02', name: 'C12-F3-R02', floor: 'F3', zone: '三层 F03-R02 教学实验室',
    photo: 'assets/img/cam3_photo.png', online: true, alarm: true, mode: 'RGB',
    quality: 'HD', fps: '25fps', updated: '14:28:37', position: 'F03-R02 室内东南角',
    note: '异常关注 · 视频 + 红外'
  },
  {
    id: 'C18-F4-实验区', name: 'C18-F4-实验区', floor: 'F4', zone: '四层交叉实验区',
    photo: 'assets/img/cam4_photo.png', online: true, alarm: false, mode: 'IR',
    quality: 'HD', fps: '20fps', updated: '14:28:34', position: '四层具身实验区西侧',
    note: '固定摄像头 · 热成像'
  }
];

/** 今日事件统计 */
export const STAT_ITEMS = [
  { key: 'abnormal', label: '异常事件',     value: 3,  cls: 'danger', icon: 'alert-tri',    filter: 'abnormal' },
  { key: 'warning',  label: '预警事件',     value: 1,  cls: 'warn',   icon: 'alert-tri',    filter: 'warning' },
  { key: 'handled',  label: '已处理事件',   value: 12, cls: 'info',   icon: 'info',         filter: 'handled' },
  { key: 'auto',     label: '自动闭环事件', value: 9,  cls: 'ok',     icon: 'check-circle', filter: 'auto' }
];

/** 事件时间轴 / 操作日志（最新在上） */
export const EVENTS = [
  {
    time: '14:27:56', type: '工单生成', icon: 'clipboard-list', cat: 'order',
    desc: '已自动生成异常工单 #WO-20250116-003（F03-R02 设备异常）',
    src: 'AI Agent', status: '已生成', tone: 'cyan',
    detail: '工单类型：异常复核；派发对象：巡检机器人 R-01（主）+ 保安 李娜（人工复核）；' +
      '触发规则：R02 区域+时段 / R06 证据不足暂停结案；trace_id TR-20250116-142756-003。'
  },
  {
    time: '14:26:41', type: '融合分析', icon: 'merge', cat: 'agent',
    desc: 'Agent 完成多模态融合分析：确认 F03-R02 存在设备异常运行风险',
    src: 'AI Agent', status: '分析完成', tone: 'cyan',
    detail: '输入：C12 RGB 检测结果（人员滞留 33 分钟）+ 热成像温度 42.3℃ + 环境噪声 58dB；' +
      '结论：设备异常运行风险（非人员违规），建议现场复核后再结案。'
  },
  {
    time: '14:25:18', type: '异常识别', icon: 'alert-tri', cat: 'alarm',
    desc: '摄像头 C12（F03-R02）检测到人员滞留与温度异常，触发告警',
    src: '视频 + 红外', status: '已确认', tone: 'yellow',
    detail: '检测框置信度 0.93；目标位于限制区域内；红外测温 42.3℃（阈值 38℃）；' +
      '同一区域 10 分钟内无重复事件，已关联至 WO-20250116-003。'
  },
  {
    time: '14:23:07', type: '机器人巡检', icon: 'robot', cat: 'robot',
    desc: '巡检机器人 R-01 已到达三层（F3），开始执行计划巡检任务',
    src: '机器人 R-01', status: '执行中', tone: 'cyan',
    detail: 'R-01 电量 82%，路径：三层电梯厅 → 中庭环廊 → F03-R02；预计 6 分钟完成近景补拍。'
  },
  {
    time: '14:20:00', type: '任务分发', icon: 'send', cat: 'system',
    desc: '系统下发今日巡检任务（共128项）：人员3人、机器人2台协同执行',
    src: '系统', status: '已下发', tone: 'cyan',
    detail: '任务来自《夜间与日常巡检计划》：固定摄像头 32 路、机器人 2 台、巡检人员 3 人；' +
      '本批次 128 项，其中重点点位 12 项。'
  },
  {
    time: '14:12:08', type: '人员巡检', icon: 'users', cat: 'robot',
    desc: '巡检员 王宇 完成 F5 教研办公区巡检，提交 21 张现场照片',
    src: '人员 G-03', status: '已完成', tone: 'green',
    detail: '巡检结论：未发现异常；F05 消防通道门磁正常；记录已归档。'
  },
  {
    time: '14:05:33', type: '设备状态', icon: 'cctv', cat: 'system',
    desc: '摄像头 C22-F6-机房 心跳恢复，重新加入实时监控',
    src: '设备网关', status: '已恢复', tone: 'green',
    detail: '断线 3 分 12 秒；期间该点位任务自动转由离线巡检计划覆盖。'
  },
  {
    time: '13:58:02', type: '规则拦截', icon: 'lock', cat: 'agent',
    desc: '未授权关闭请求被拦截：操作者缺少保安角色上下文',
    src: '后端校验', status: '已拦截', tone: 'red',
    detail: '规则 R07：关单须由授权保安提交处理意见；事件状态保持 PENDING_CLOSE 未改变。'
  }
];

/** AI 融合分析卡片 */
export const AI_CASE = {
  title: 'Room F03-R02 异常识别',
  tag: '已转人工复核',
  roomId: 'F03-R02',
  floor: 'F3',
  eventId: 'WO-20250116-003',
  facts: [
    { icon: 'eye', label: '视觉识别：', text: '检测到人员滞留（>30分钟）', conf: 0.93 },
    { icon: 'thermal', label: '红外感知：', text: '设备区域温度异常（42.3℃，阈值 38℃）', conf: 0.88 },
    { icon: 'wave', label: '音频分析：', text: '存在持续设备运行噪声', conf: 0.71 },
    { icon: 'merge', label: '融合结论：', text: 'F03-R02 存在设备异常运行风险，建议立即复核。', conf: null }
  ],
  timeline: [
    { t: '14:24:10', s: 'C12 检测到人员滞留（红外 + RGB）', done: true },
    { t: '14:25:18', s: '生成待复核事件并触发 Agent 分析', done: true },
    { t: '14:26:41', s: '多模态融合完成，判定设备异常风险', done: true },
    { t: '14:27:56', s: '派发 R-01 复核 + 保安人工确认', done: true },
    { t: '—', s: '等待保安提交处理意见后关闭', done: false, now: true }
  ]
};

/** 今日汇总 */
export const SUMMARY = {
  tasksToday: 128, tasksDone: 119, completion: 93, alertsPending: 3,
  camerasOnline: 32, camerasTotal: 32, robotsOnline: 2, peopleOnline: 3,
  closedLoop: 93, handled: 12, autoClosed: 9, abnormal: 3, warning: 1
};

/** 工单（工单管理页） */
export const WORK_ORDERS = [
  {
    id: 'WO-20250116-003', event: 'EV-20250116-003', room: 'F03-R02', floor: 'F3',
    type: '设备异常复核', state: '执行中', owner: 'R-01 / 李娜', created: '14:27:56',
    rule: 'R02 / R06', note: '人员滞留 + 设备温度异常，需现场近景补拍与人工确认'
  },
  {
    id: 'WO-20250116-002', event: 'EV-20250116-002', room: 'F04-R01', floor: 'F4',
    type: '例行巡检', state: '执行中', owner: 'R-02', created: '14:02:11',
    rule: 'R04', note: '具身智能实验室日常巡检（计划任务）'
  },
  {
    id: 'WO-20250116-001', event: 'EV-20250116-001', room: 'F02-R03', floor: 'F2',
    type: '人员滞留复核', state: '已关闭', owner: '王宇', created: '11:36:02',
    rule: 'R02 / R07', note: '保安核实为加班教研人员，已登记后关闭'
  },
  {
    id: 'WO-20250115-014', event: 'EV-20250115-014', room: 'F05-R02', floor: 'F5',
    type: '设备离线补证', state: '待处理', owner: '待派单', created: '昨日 22:41',
    rule: 'R01 / R05', note: '机器人离线且保安均忙碌，事件进入 PENDING_DISPATCH'
  }
];

/** 资源状态（调度页） */
export const RESOURCES = [
  { id: 'R-01', kind: 'robot', name: '巡检机器人 R-01', online: true, busy: true,  pos: 'F3 中庭环廊', extra: '电量 82%' },
  { id: 'R-02', kind: 'robot', name: '巡检机器人 R-02', online: true, busy: true,  pos: 'F4 交叉实验区', extra: '电量 67%' },
  { id: 'G-01', kind: 'guard', name: '保安 张明', online: true, busy: true,  pos: 'F4 东侧', extra: '已接单 1 个' },
  { id: 'G-02', kind: 'guard', name: '保安 李娜', online: true, busy: true,  pos: 'F3 教学研讨区', extra: '已接单 1 个' },
  { id: 'G-03', kind: 'guard', name: '保安 王宇', online: true, busy: false, pos: 'F5 教研办公区', extra: '可接单' }
];
