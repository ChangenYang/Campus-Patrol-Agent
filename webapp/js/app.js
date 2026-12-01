/* =====================================================================
   主应用：渲染面板 + 交互装配
   ===================================================================== */
import { hydrateIcons, icon } from './icons.js';
import { $, $$, h, toast, modal, drawer, confirmBox, ringSet } from './ui.js';
import { SITE, FLOORS, PEOPLE, ROBOTS, CAMERAS, STAT_ITEMS, EVENTS, AI_CASE, SUMMARY, WORK_ORDERS, RESOURCES, enrichFloors } from './data.js';
import { BUILDING } from './building.js';
import { initScene, scene } from './scene.js';
import { initPages, openPage } from './pages.js';
import {
  runtimeCfg,
  fetchOverview,
  switchCameraVideoSource,
  switchCameraMode,
  uploadCameraVideo,
  triggerAgentInspect,
  dispatchBackendTask,
  setRobotStatus,
  sendRobotReport,
  sendGuardAction,
  pingGeminiApi,
  resetBackendDemo,
  connectMonitorWS,
} from './api.js';

/* ------------------------------ 全局状态 ------------------------------ */
export const state = {
  nav: 'overview',
  floor: 'F3',                    // 当前聚焦楼层（默认 F3）
  view: 'model',                  // model | plan | chart
  tools: { explode: false, slice: false, locate: false, route: true, cameras: false, robots: true, guards: false, fusion: false },
  tlFilter: 'all',
  events: EVENTS.map(e => ({ ...e })),
  aiMarked: false,
  selectedRoom: 'F03-R02'
};

const NAV_ITEMS = [
  { key: 'overview', label: '巡检总览', icon: 'home' },
  { key: 'twin', label: '数字孪生', icon: 'cube' },
  { key: 'monitor', label: '实时监控', icon: 'cctv' },
  { key: 'events', label: '异常事件', icon: 'alert-box', badge: 3 },
  { key: 'orders', label: '工单管理', icon: 'clipboard-list' },
  { key: 'analytics', label: '统计分析', icon: 'analytics' },
  { key: 'settings', label: '系统设置', icon: 'gear' }
];

/* ------------------------------ 主题切换（深色指挥 / 浅色晨光） ------------------------------ */
export function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme, persist = true) {
  const mode = theme === 'light' ? 'light' : 'dark';
  if (mode === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  if (persist) {
    try { localStorage.setItem('slai_theme', mode); } catch (_) {}
  }
  const logo = $('#brandLogo');
  if (logo) {
    logo.src = mode === 'light' ? 'assets/img/slai_logo_color.png' : 'assets/img/slai_logo_dark.png';
  }
  const btn = $('#themeToggle');
  if (btn) {
    btn.innerHTML = mode === 'light'
      ? `<span class="ic" data-icon="moon"></span><span>深色版</span>`
      : `<span class="ic" data-icon="sun"></span><span>浅色版</span>`;
    btn.title = mode === 'light' ? '切换回深色指挥中心风格' : '切换为浅色晨光建筑风格（支持 ?theme=light 或 /light）';
    hydrateIcons(btn);
  }
  if (scene.viewer && typeof scene.viewer.setTheme === 'function') {
    scene.viewer.setTheme(mode);
  }
}

/* ------------------------------ 舞台缩放 ------------------------------ */
function scaleStage() {
  const s = Math.min(window.innerWidth / 1672, window.innerHeight / 941);
  $('#stage').style.transform = `scale(${s})`;
}
window.addEventListener('resize', scaleStage);

/* ------------------------------ 顶部 ------------------------------ */
function initHeader() {
  const tick = () => {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const wd = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    $('#dateTxt').textContent = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    $('#timeTxt').textContent = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    $('#weekTxt').textContent = wd;
  };
  tick(); setInterval(tick, 1000);

  $('#sysStatus').addEventListener('click', () => openSysStatus());
  $('#agentBtn')?.addEventListener('click', () => openAgentConsole());
  $('#weather').addEventListener('click', () => {
    modal({
      title: '校园环境与楼栋资料（模拟天气）', iconName: 'info', width: 500,
      body: `<dl class="kv">
        <dt>所属院校</dt><dd>${SITE.collegeCn}（${SITE.collegeEn} · ${SITE.collegeAbbr}）</dd>
        <dt>建筑地址</dt><dd>${SITE.address}</dd>
        <dt>建筑规模</dt><dd>${SITE.buildingMeta}</dd>
        <dt>当前气象</dt><dd>深圳 · 多云 18 ~ 28℃，当前 26℃（演示模拟）</dd>
      </dl>`
    });
  });
}

function openSysStatus() {
  const rt = runtimeCfg.runtimeInfo;
  const rows = runtimeCfg.connected && rt ? [
    ['后端连接状态', '已连接', `局域网地址 http://${runtimeCfg.lanIp}:${location.port || 8000}（WebSocket实时同步）`, 'ok'],
    ['视觉推理与视频流', '在线', `模式 ${rt.inference_mode} · 支持 ${runtimeCfg.videoSources.length} 套室内动态视频源切换`, 'ok'],
    ['Agent 调度引擎', rt.gemini_key_configured || runtimeCfg.geminiKey ? '在线' : '待填Key', `Gemini (${rt.gemini_model}) + R01–R07 确定性校验`, rt.gemini_key_configured || runtimeCfg.geminiKey ? 'ok' : 'warn'],
    ['ACSR 在线权重', rt.acsr?.online_acsr_ready ? '就绪' : '回放模式', rt.acsr?.online_acsr_ready ? rt.acsr.acsr_weight_path : '已接入室内多模态回放与实时门控，预留权重热挂载', rt.acsr?.online_acsr_ready ? 'ok' : 'warn'],
    ['手机保安手持端', '在线', `局域网手机访问 http://${runtimeCfg.lanIp}:${location.port || 8000}/guard`, 'ok'],
  ] : [
    ['视觉推理服务', '演示模式', '离线静态预览（未连接 FastAPI 后端）', 'warn'],
    ['本地数据库', '未连接', '请启动 uvicorn app.server:app 启用 SQLite 持久化', 'warn'],
  ];
  modal({
    title: '系统运行状态与局域网入口', iconName: 'shield', width: 680,
    body: `<div class="info-box" style="margin-bottom:12px">${SITE.sourceNote}</div>
      <table class="dtable"><thead><tr><th>模块</th><th>状态</th><th>说明</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${r[0]}</td><td><span class="tag ${r[3] === 'ok' ? 'tag-green' : 'tag-yellow'}">${r[1]}</span></td><td class="muted">${r[2]}</td></tr>`).join('')}
      </tbody></table>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <a class="btn" href="/guard" target="_blank">打开保安手持端</a>
      <button class="btn btn-primary" id="sysOpenAgent">打开 Agent 控制台</button>`,
  });
  $('#sysOpenAgent') && ($('#sysOpenAgent').onclick = () => { closeAll(); openAgentConsole(); });
}

export function openAgentConsole() {
  const srcOpts = (runtimeCfg.videoSources || []).map(s => `<option value="${s.source_id}">${s.title}</option>`).join('');
  const m = modal({
    title: '多模态 Agent & Gemini / 视频源控制台', iconName: 'ai', width: 760,
    body: `
      <div class="grid-2" style="gap:12px;margin-bottom:12px">
        <div class="form-row"><label>调度大模型引擎</label>
          <select id="agProvider">
            <option value="gemini"${runtimeCfg.provider === 'gemini' ? ' selected' : ''}>Gemini 原生 Tool Calling（推荐）</option>
            <option value="rule_fallback"${runtimeCfg.provider === 'rule_fallback' ? ' selected' : ''}>本地确定性规则兜底（零外部依赖）</option>
          </select></div>
        <div class="form-row"><label>Gemini 模型</label>
          <input id="agModel" type="text" value="${runtimeCfg.geminiModel}" /></div>
      </div>
      <div class="form-row"><label>Gemini API Key（留空自动读取后端 .env；填入仅保存在本机浏览器）</label>
        <div style="display:flex;gap:8px">
          <input id="agKey" type="password" value="${runtimeCfg.geminiKey}" placeholder="AIza..." style="flex:1" />
          <button class="btn" id="agPing">测试连通性</button>
        </div>
      </div>
      <div class="grid-2" style="gap:12px;margin-top:10px">
        <div class="form-row"><label>ACSR 在线推理模型切换</label>
          <select id="agInferMode">
            <option value="acsr_online"${runtimeCfg.inferenceMode === 'acsr_online' ? ' selected' : ''}>自动路由 Online（室内RGB-D / 室外RGBT）</option>
            <option value="acsr_indoor"${runtimeCfg.inferenceMode === 'acsr_indoor' ? ' selected' : ''}>强制使用 室内 NYU RGB-D 权重 (Online)</option>
            <option value="acsr_outdoor"${runtimeCfg.inferenceMode === 'acsr_outdoor' ? ' selected' : ''}>强制使用 室外 LLVIP RGBT 权重 (Online)</option>
            <option value="replay_indoor"${runtimeCfg.inferenceMode === 'replay_indoor' ? ' selected' : ''}>预计算回放模式（无GPU兜底）</option>
          </select></div>
        <div class="form-row"><label>目标监控摄像头</label>
          <select id="agCam">
            ${CAMERAS.map(c => `<option value="${c.id}"${c.id === 'C12-F3-R02' ? ' selected' : ''}>${c.name}（${c.zone}）</option>`).join('')}
          </select></div>
      </div>
      <div class="form-row" style="margin-top:8px"><label>快速切换该路演示视频源</label>
        <div style="display:flex;gap:6px">
          <select id="agSrc" style="flex:1">${srcOpts || '<option>请先连接后端</option>'}</select>
          <button class="btn" id="agSwitchVid">切换视频</button>
        </div></div>
      <div class="form-row"><label>给 Agent 的自然语言巡检指令</label>
        <textarea id="agPrompt" rows="2">请检查 C12-F3-R02 实验室最新室内双模态画面，严格按照夜间巡检规则执行质量门控、越界判定与资源调度。</textarea></div>
      <div class="info-box mono" id="agOut" style="margin-top:10px;max-height:190px;overflow:auto;font-size:12px;line-height:1.6">
        局域网保安手机端：http://${runtimeCfg.lanIp}:${location.port || 8000}/guard ｜ 调试台：/debug ｜ API文档：/docs
      </div>`,
    footer: `<button class="btn" id="agReset">重置SQLite演示库</button>
      <button class="btn" data-close-btn>关闭</button>
      <button class="btn btn-primary" id="agRun"><span class="ic" data-icon="send"></span>执行 Agent 巡检闭环</button>`,
  });

  const saveCfg = () => {
    runtimeCfg.provider = m.el.querySelector('#agProvider').value;
    runtimeCfg.geminiKey = m.el.querySelector('#agKey').value.trim();
    runtimeCfg.geminiModel = m.el.querySelector('#agModel').value.trim() || 'gemini-2.5-flash';
    runtimeCfg.inferenceMode = m.el.querySelector('#agInferMode').value;
    localStorage.setItem('hetao_provider', runtimeCfg.provider);
    localStorage.setItem('hetao_gemini_key', runtimeCfg.geminiKey);
    localStorage.setItem('hetao_gemini_model', runtimeCfg.geminiModel);
    localStorage.setItem('hetao_inference_mode', runtimeCfg.inferenceMode);
  };

  m.el.querySelector('#agPing').onclick = async () => {
    saveCfg();
    const out = m.el.querySelector('#agOut');
    out.textContent = '正在测试 Gemini API 连通性...';
    try {
      const res = await pingGeminiApi(runtimeCfg.geminiKey, runtimeCfg.geminiModel);
      out.textContent = JSON.stringify(res, null, 2);
      toast(res.ok ? 'Gemini 连通性测试通过' : 'Gemini 测试失败：' + res.error, res.ok ? 'ok' : 'err', 3000);
    } catch (e) {
      out.textContent = '请求失败: ' + e.message;
    }
  };

  m.el.querySelector('#agSwitchVid').onclick = async () => {
    const camId = m.el.querySelector('#agCam').value;
    const srcId = m.el.querySelector('#agSrc').value;
    try {
      const res = await switchCameraVideoSource(camId, srcId);
      if (res.code === 0) {
        toast(`已切换 ${camId} 演示视频：${res.data.source.title}`, 'ok', 2800);
        await syncFromBackend();
      }
    } catch (e) { toast('切换失败：' + e.message, 'err'); }
  };

  m.el.querySelector('#agReset').onclick = async () => {
    try {
      await resetBackendDemo();
      toast('SQLite 数据库已重置为初始状态', 'ok', 2200);
      await syncFromBackend();
    } catch (e) { toast('重置失败：' + e.message, 'err'); }
  };

  m.el.querySelector('#agRun').onclick = async () => {
    saveCfg();
    const camId = m.el.querySelector('#agCam').value;
    const prompt = m.el.querySelector('#agPrompt').value;
    const out = m.el.querySelector('#agOut');
    out.textContent = 'Agent 正在抓取当前视频帧并执行多模态工具调用...';
    try {
      const res = await triggerAgentInspect({ cameraId: camId, prompt });
      out.textContent = `引擎: ${res.engine_used}\nTrace: ${res.trace_id} | Event: ${res.event_id || '无(仅日志)'}\n调用链: ${(res.steps || []).map(s => s.tool_name).join(' → ')}\n${res.fallback_reason ? '降级原因: ' + res.fallback_reason + '\n' : ''}\n${res.reply}`;
      toast(`巡检完成 (${res.engine_used})`, 'ok', 3000);
      await syncFromBackend();
    } catch (e) {
      out.textContent = '执行失败: ' + e.message;
      toast('Agent 执行失败：' + e.message, 'err');
    }
  };
}

/* ------------------------------ 导航 ------------------------------ */
function initNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  NAV_ITEMS.forEach((it, i) => {
    if (i > 0) nav.appendChild(h('i', { class: 'nav-sep' }));
    const el = h('button', {
      class: `nav-item${it.key === state.nav ? ' active' : ''}`,
      dataset: { nav: it.key }
    }, `<span class="ic" data-icon="${it.icon}"></span>${it.label}${it.badge ? `<i class="nav-badge">${it.badge}</i>` : ''}`);
    nav.appendChild(el);
  });
  nav.appendChild(h('div', { class: 'nav-spacer' }));
  const acts = h('div', { class: 'nav-actions' },
    `<button class="theme-pill" id="themeToggle" title="切换浅色 / 深色风格"><span class="ic" data-icon="sun"></span><span>浅色版</span></button>
     <button class="demo-pill" id="navDemoPill" title="查看演示环境与数据口径"><i></i><span id="navDemoTxt">演示数据</span></button>
     <button class="icon-btn" id="navSearch" title="全局搜索（/）"><span class="ic" data-icon="search"></span></button>
     <button class="icon-btn" id="navFull" title="全屏显示（F）"><span class="ic" data-icon="fullscreen"></span></button>
     <button class="icon-btn" id="navHelp" title="帮助与建筑资料"><span class="ic" data-icon="info"></span></button>`);
  nav.appendChild(acts);
  hydrateIcons(nav);

  nav.addEventListener('click', e => {
    if (e.target.closest('#themeToggle')) {
      const next = getTheme() === 'light' ? 'dark' : 'light';
      applyTheme(next, true);
      toast(next === 'light' ? '已切换至浅色晨光建筑风格' : '已切换回深色指挥中心风格', 'ok', 1800);
      return;
    }
    const item = e.target.closest('.nav-item');
    if (item) {
      const key = item.dataset.nav;
      if (key === 'overview') {
        setNav('overview');
        toast('已回到巡检总览', 'ok', 1400);
      } else {
        openPage(key);
      }
      return;
    }
    if (e.target.closest('#navSearch')) openSearch();
    if (e.target.closest('#navFull')) toggleFullscreen();
    if (e.target.closest('#navHelp') || e.target.closest('#navDemoPill')) openHelp();
  });
}

export function setNav(key) {
  state.nav = key;
  $$('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.nav === key));
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().then(() => toast('已进入全屏，按 Esc 退出', 'ok', 1600))
      .catch(() => toast('浏览器拒绝了全屏请求', 'warn'));
  } else document.exitFullscreen?.();
}

function openHelp() {
  modal({
    title: '深圳河套学院（SLAI）建筑资料与数据说明', iconName: 'info', width: 700,
    body: `<div class="info-box" style="margin-bottom:12px">
      <b>院校与建筑事实：</b>${SITE.collegeCn}（${SITE.collegeEn}，简称 ${SITE.collegeAbbr}）教学科研综合楼位于${SITE.address}，${SITE.buildingMeta}。中央视口直接运行实时 Three.js 建筑三维模型，房间布局为教学楼功能示意分区。
    </div>
    <dl class="kv">
      <dt>实时/回放</dt><dd>支持接入动态视频流与示例素材回放</dd>
      <dt>三维模型</dt><dd>hetau_teaching_building.glb（回字形 6 层 + B1，支持原地拆解、上层剖切与 3D 巡航机器人）</dd>
      <dt>快捷键</dt><dd>R 复位三维视角 · F 全屏 · Esc 关闭浮层 · 1~6 切换楼层</dd>
      <dt>接口契约</dt><dd>/api/dashboard/overview · /api/buildings · /api/events · /ws/monitor</dd>
    </dl>`,
    footer: `<button class="btn btn-primary" data-close-btn>知道了</button>`
  });
}

function openSearch() {
  const items = [
    ...FLOORS.map(f => ({ t: '楼层', n: `${f.id} ${f.zone}`, act: () => { selectFloor(f.id); } })),
    ...PEOPLE.map(p => ({ t: '人员', n: `${p.name} · ${p.role} · ${p.floor}`, act: () => openPerson(p.id) })),
    ...ROBOTS.map(r => ({ t: '机器人', n: `${r.id} · ${r.floor} · 电量${r.battery}%`, act: () => openRobot(r.id) })),
    ...CAMERAS.map(c => ({ t: '摄像头', n: `${c.name} · ${c.zone}`, act: () => openCamera(c.id) })),
    ...BUILDING.floors.flatMap(f => f.rooms.map(r => ({
      t: '房间', n: `${r.id} · ${r.name} · ${f.id}`,
      act: () => {
        const fl = FLOORS.find(x => x.src === f.id);
        if (fl) selectFloor(fl.id);
        scene.setView('plan');
        toast(`已定位 ${r.id} ${r.name}`, 'ok', 1600);
      }
    }))),
    ...state.events.map(e => ({ t: '事件', n: `${e.time} ${e.type} ${e.desc.slice(0, 18)}…`, act: () => openEventDetail(e) }))
  ];
  const m = modal({
    title: '全局搜索', iconName: 'search', width: 620,
    body: `<input id="q" class="q-input" placeholder="输入楼层 / 人员 / 设备 / 事件关键词…" autocomplete="off" />
      <div id="qr" style="margin-top:10px;max-height:380px;overflow:auto"></div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>`
  });
  const q = m.el.querySelector('#q'), qr = m.el.querySelector('#qr');
  const draw = () => {
    const kw = q.value.trim();
    const list = items.filter(i => !kw || i.n.includes(kw)).slice(0, 14);
    qr.innerHTML = list.length
      ? list.map((i, idx) => `<div class="list-row" data-i="${idx}"><div class="lr-main"><b>${i.n}</b><em>${i.t}</em></div><span class="ic" data-icon="arrow-right"></span></div>`).join('')
      : `<div class="muted" style="padding:20px;text-align:center">没有匹配结果</div>`;
    hydrateIcons(qr);
    qr.querySelectorAll('.list-row').forEach(row => {
      row.onclick = () => { m.close(); list[+row.dataset.i].act(); };
    });
  };
  q.addEventListener('input', draw); draw();
  q.style.cssText = 'width:100%;background:rgba(6,22,40,.9);border:1px solid rgba(70,160,210,.4);border-radius:6px;color:#e6f6ff;font-family:inherit;font-size:14px;padding:11px 13px;outline:none';
  setTimeout(() => q.focus(), 80);
}

/* ------------------------------ 巡检总览 ------------------------------ */
function initOverview() {
  $('#ovTasks').textContent = SUMMARY.tasksToday;
  $('#ovAlerts').textContent = SUMMARY.alertsPending;
  ringSet($('#ovRing'), SUMMARY.completion);

  $('#cardOverview').addEventListener('click', e => {
    const t = e.target.closest('.ov-tile');
    if (!t) return;
    const act = t.dataset.act;
    if (act === 'tasks') openTasks();
    if (act === 'rate') openCompletion();
    if (act === 'alerts') openAlerts();
  });
}

function openTasks() {
  drawer({
    title: '今日巡检任务', sub: `共 ${SUMMARY.tasksToday} 项 · 已完成 ${SUMMARY.tasksDone} 项`, iconName: 'clipboard',
    body: `<div class="grid-3" style="margin-bottom:14px">
        ${kpi('任务总数', SUMMARY.tasksToday, '项', '含重点点位 12 项')}
        ${kpi('已完成', SUMMARY.tasksDone, '项', '完成率 93%', 'ok')}
        ${kpi('执行中', 6, '项', '人员 3 / 机器人 2', 'warn')}
      </div>
      <div class="sec-t">任务清单（按楼层）</div>
      ${FLOORS.map(f => `<div class="list-row" data-floor="${f.id}">
        <span class="ic" data-icon="layers"></span>
        <div class="lr-main"><b>${f.id} · ${f.zone}</b>
          <em>进度 ${f.progress}% · ${f.alerts ? `${f.alerts} 项告警待处理` : '无告警'}</em></div>
        <span class="tag ${f.state === 'abnormal' ? 'tag-red' : f.state === 'warning' ? 'tag-yellow' : 'tag-green'}">${f.stateText}</span>
      </div>`).join('')}`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn btn-primary" id="taskNew"><span class="ic" data-icon="send"></span>立即下发新一轮</button>`
  });
  $$('#drawerRoot .list-row').forEach(r => r.onclick = () => { selectFloor(r.dataset.floor); });
  $('#taskNew') && ($('#taskNew').onclick = async () => {
    if (runtimeCfg.connected) {
      toast('正在调用 Agent 对当前主监控画面执行巡检研判…', 'ok', 2200);
      try {
        const res = await triggerAgentInspect({ cameraId: 'C12-F3-R02' });
        toast(`Agent 巡检完成 (${res.engine_used})`, 'ok', 2800);
        await syncFromBackend();
      } catch (e) { toast('Agent 调用失败：' + e.message, 'err'); }
      return;
    }
    addEvent({
      time: nowTime(), type: '任务分发', icon: 'send', cat: 'system',
      desc: `值班人员手动下发新一轮巡检任务（共 ${SUMMARY.tasksToday} 项）`, src: '值班人员',
      status: '已下发', tone: 'cyan', detail: '由巡检总览面板触发；接口 POST /api/tasks/dispatch 预留。'
    });
    toast('新一轮巡检任务已下发', 'ok');
  });
}

function openCompletion() {
  const done = SUMMARY.tasksDone, all = SUMMARY.tasksToday;
  drawer({
    title: '巡检完成率', sub: `${SUMMARY.completion}% · ${done}/${all}`, iconName: 'chart2',
    body: `<div class="grid-2" style="margin-bottom:16px">
        ${kpi('完成率', SUMMARY.completion, '%', '目标 ≥ 90%', 'ok')}
        ${kpi('未完成', all - done, '项', '1 项等待人工确认', 'warn')}
      </div>
      <div class="sec-t">分层完成情况</div>
      ${FLOORS.map(f => `<div class="list-row" style="cursor:default">
        <div class="lr-main"><b>${f.id} ${f.zone}</b><em>${f.progress}%${f.alerts ? ` · ${f.alerts} 项告警` : ''}</em>
        <div class="bar ${f.state === 'abnormal' ? 'bad' : f.state === 'warning' ? 'warn' : ''}" style="margin-top:6px"><i style="width:${f.progress}%"></i></div></div>
        <b class="num" style="font-size:15px">${f.progress}%</b>
      </div>`).join('')}`,
    footer: `<button class="btn" data-close-btn>关闭</button>`
  });
}

function openAlerts() {
  const activeOrders = WORK_ORDERS.filter(w => w.raw_status !== 'CLOSED' && w.state !== '已关闭');
  const list = activeOrders.length
    ? activeOrders.map(w => ({
        id: w.id,
        t: `${w.room} ${w.type}`,
        s: w.state,
        tone: w.raw_status === 'PENDING_EVIDENCE' || w.raw_status === 'PENDING_DISPATCH' ? 'yellow' : 'red',
        t2: w.created,
      }))
    : [
        { id: 'WO-20250116-003', t: 'F03-R02 夜间滞留复核', s: '待复核', tone: 'red', t2: '23:18' },
      ];
  drawer({
    title: '待处理告警', sub: `${activeOrders.length} 项活跃`, iconName: 'alert-tri',
    body: activeOrders.length
      ? list.map(a => `<div class="list-row" data-wo="${a.id}">
          <span class="ic" data-icon="alert-tri"></span>
          <div class="lr-main"><b>${a.t}</b><em>${a.id} · ${a.t2}</em></div>
          <span class="tag ${a.tone === 'red' ? 'tag-red' : 'tag-yellow'}">${a.s}</span>
        </div>`).join('')
      : `<div class="info-box">当前暂无未闭环告警，可在「Agent 控制台」触发新一轮巡检演练。</div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn btn-primary" id="alertDispatch">派发工单</button>`
  });
  $$('#drawerRoot .list-row').forEach(r => r.onclick = () => { openWorkOrder(r.dataset.wo); });
  const b = $('#alertDispatch'); if (b) b.onclick = () => dispatchDialog();
}

function kpi(label, val, unit, foot, cls = '') {
  return `<div class="kpi ${cls}"><em>${label}</em><strong>${val}<small>${unit}</small></strong>
    <div class="kpi-foot">${foot}</div></div>`;
}

/* ------------------------------ 楼层表 ------------------------------ */
function initFloors() {
  const box = $('#floorRows');
  box.innerHTML = FLOORS.map(f => `
    <div class="ft-row${f.id === state.floor ? ' active' : ''}" data-floor="${f.id}" title="${f.centers || f.zone}">
      <span class="f-id"><b>${f.id}</b><span>${f.shortZone || f.zone}</span></span>
      <span class="f-st ${f.state}"><i class="f-dot ${f.state}"></i><em>${f.stateText}</em></span>
      <span class="f-pr"><span class="bar ${f.state === 'warning' ? 'warn' : f.state === 'abnormal' ? 'bad' : 'ok'}"><i style="width:${f.progress}%"></i></span><b>${f.progress}%</b></span>
      <span class="f-al ${f.alerts ? (f.state === 'abnormal' ? 'bad' : 'warn') : ''}">${f.alerts ? `${f.alerts} 项` : '—'}</span>
    </div>`).join('');
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const row = e.target.closest('.ft-row');
      if (row) selectFloor(row.dataset.floor);
    });
  }
}

export function selectFloor(id, fromViewer = false) {
  if (!id) return;
  state.floor = id;
  $$('.ft-row').forEach(r => r.classList.toggle('active', r.dataset.floor === id));
  scene.onFloorChange(id, fromViewer);
  const f = FLOORS.find(x => x.id === id);
  if (f && !fromViewer) toast(`已定位 ${f.id} ${f.zone}${f.alerts ? ` · ${f.alerts} 项告警` : ''}`, f.state === 'abnormal' ? 'warn' : 'ok', 1800);
}

/* ------------------------------ 人员 ------------------------------ */
function initPeople() {
  const box = $('#peopleList');
  box.innerHTML = PEOPLE.map(p => `
    <div class="person" data-person="${p.id}">
      <img class="av" src="${p.avatar}" alt="${p.name}" />
      <div class="p-main">
        <div class="p-name"><b>${p.name}</b><em>${p.role}</em></div>
        <div class="p-loc"><span class="ic" data-icon="pin" style="width:13px;height:13px"></span>${p.floor} 楼层巡检</div>
        <div class="p-state ${p.state === '已完成' ? 'done' : ''}">
          ${p.state === '已完成'
            ? '<i class="chk"><svg viewBox="0 0 24 24" fill="none" stroke="#04160d" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg></i>'
            : '<i class="dot"></i>'}${p.state}
        </div>
        <div class="p-bar"><span class="bar ok"><i style="width:${p.progress}%"></i></span><b>${p.progress}%</b></div>
      </div>
    </div>`).join('');
  hydrateIcons(box);
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const p = e.target.closest('.person');
      if (p) openPerson(p.dataset.person);
    });
  }
  const all = $('[data-act="people-all"]');
  if (all) all.onclick = () => drawer({
    title: '巡检人员', sub: `${PEOPLE.length} 人在线`, iconName: 'users',
    body: PEOPLE.map(p => `<div class="list-row" data-p="${p.id}">
      <img class="av" src="${p.avatar}" style="width:38px;height:38px;border-radius:4px;object-fit:cover" />
      <div class="lr-main"><b>${p.name} · ${p.role}</b><em>${p.floor} 楼层巡检 · 进度 ${p.progress}%</em></div>
      <span class="tag ${p.state === '已完成' ? 'tag-green' : 'tag-cyan'}">${p.state}</span></div>`).join(''),
    footer: `<button class="btn" data-close-btn>关闭</button>`
  });
}

export function openPerson(id) {
  const p = PEOPLE.find(x => x.id === id); if (!p) return;
  drawer({
    title: p.name, sub: `${p.role} · ${p.id}`, iconName: 'user',
    body: `<div class="profile">
      <img class="avatar-lg" src="${p.avatar}" alt="${p.name}">
      <div><div class="pf-name">${p.name}</div><div class="pf-role">${p.role} · ${p.floor} 楼层巡检</div>
        <div style="margin-top:8px"><span class="tag ${p.state === '已完成' ? 'tag-green' : 'tag-cyan'}">${p.state}</span>
        <span class="tag" style="margin-left:6px">${p.progress}%</span></div></div>
    </div>
    <div class="sec-t">当前任务</div>
    <dl class="kv">
      <dt>巡检区域</dt><dd>${p.area}</dd>
      <dt>巡检进度</dt><dd>${p.progress}% ${p.since}</dd>
      <dt>最近回传</dt><dd>${p.lastCheck} · 图片 ${p.uploaded} 张 · 发现问题 ${p.found} 个</dd>
      <dt>班次</dt><dd>${p.shift} · ${p.phone}</dd>
      <dt>巡检路线</dt><dd>${p.route.join(' → ')}</dd>
    </dl>
    <div class="sec-t" style="margin-top:16px">今日巡检回传抓拍</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
      ${['C01-F1-大厅', 'C08-F3-走廊', 'C12-F3-R02'].map((cid, i) => {
        const src = runtimeCfg.connected ? `/api/video/frame/${encodeURIComponent(cid)}?mode=RGB&t=${Date.now()}` : `assets/img/cam${i + 1}_photo.png`;
        return `<div style="position:relative">
          <img src="${src}" onerror="this.src='assets/img/cam${i + 1}_photo.png'" style="width:100%;height:86px;object-fit:cover;border-radius:4px;border:1px solid rgba(80,160,210,.35)">
          <span style="position:absolute;left:4px;bottom:4px;font-size:10px;padding:1px 5px;border-radius:3px;background:rgba(6,16,30,.82);color:#cfe9ff">${cid}</span>
        </div>`;
      }).join('')}
    </div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn" id="pLocate"><span class="ic" data-icon="pin"></span>在模型中定位</button>
      <button class="btn btn-primary" id="pCall"><span class="ic" data-icon="send"></span>发送呼叫</button>`
  });
  const loc = $('#pLocate'); if (loc) loc.onclick = () => { selectFloor(p.floor); toast(`已定位 ${p.name}（${p.floor}）`, 'ok'); };
  const call = $('#pCall'); if (call) call.onclick = () => {
    addEvent({ time: nowTime(), type: '人员调度', icon: 'users3', cat: 'robot', desc: `值班中心向 ${p.name} 发送现场呼叫`, src: '值班人员', status: '已发送', tone: 'cyan', detail: `对象 ${p.id}；通道：对讲（模拟）。` });
    toast(`已向 ${p.name} 发送呼叫`, 'ok');
  };
}

/* ------------------------------ 机器人 ------------------------------ */
function initRobots() {
  const box = $('#robotList');
  box.innerHTML = ROBOTS.map(r => {
    const ratio = Math.max(0.08, Math.min(1, Number(r.battery || 0) / 100));
    const lvCls = r.battery < 25 ? 'lv3' : r.battery < 70 ? 'lv2' : '';
    return `
    <div class="robot" data-robot="${r.id}">
      <img class="rb-img" src="${r.img}" alt="${r.id}">
      <div class="rb-main">
        <div class="rb-name"><b>${r.id}</b><em>${r.model}</em></div>
        <div class="rb-row">
          <span class="batt"><i class="batt-ic ${lvCls}" style="--battery-ratio:${ratio.toFixed(2)}"></i><b>${r.battery}%</b></span>
          <span class="rb-pin"><span class="ic" data-icon="pin" style="width:13px;height:13px"></span>${r.floor} · ${r.patrolState || '巡检中'}</span>
          <span class="rb-state ${r.busy ? '' : 'busy'}">${r.state}</span>
        </div>
      </div>
    </div>`;
  }).join('');
  hydrateIcons(box);
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const r = e.target.closest('.robot');
      if (r) openRobot(r.dataset.robot);
    });
  }
  const all = $('[data-act="robots-all"]');
  if (all) all.onclick = () => openPage('resources');
}

export function openRobot(id) {
  const r = ROBOTS.find(x => x.id === id); if (!r) return;
  drawer({
    title: r.id, sub: `${r.model} · ${r.state}`, iconName: 'robot',
    body: `<div class="profile">
      <img src="${r.img}" style="width:110px;height:76px;object-fit:contain;filter:drop-shadow(0 6px 14px rgba(0,20,40,.6))">
      <div><div class="pf-name">${r.id}</div><div class="pf-role">${r.model} · 当前 ${r.floor} 层</div>
      <div style="margin-top:8px"><span class="tag tag-green">${r.state}</span>
      <span class="tag ${r.battery < 70 ? 'tag-yellow' : 'tag-cyan'}" style="margin-left:6px">电量 ${r.battery}%</span></div></div>
    </div>
    <div class="sec-t">实时遥测</div>
    <dl class="kv">
      <dt>当前任务</dt><dd>${r.task} · ${r.taskId}</dd>
      <dt>巡检路线</dt><dd>${r.route}</dd>
      <dt>速度</dt><dd>${r.speed} · 最近上报 ${r.lastReport}</dd>
      <dt>位姿</dt><dd>局部坐标 x=${r.pose.x.toFixed(1)} y=${r.pose.y.toFixed(1)} · ${r.pose.floor}</dd>
    </dl>
    <div class="sec-t" style="margin-top:16px">任务执行记录</div>
    <div class="steps">
      <div class="step done"><b>接收复核任务</b><em>14:27:56 · 来自 Agent 派单</em></div>
      <div class="step done"><b>到达目标楼层</b><em>14:29:10 · ${r.floor} 电梯厅</em></div>
      <div class="step now"><b>近景补拍中</b><em>预计 14:33 回传证据</em></div>
      <div class="step"><b>回传证据并释放资源</b><em>等待执行</em></div>
    </div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn" id="rOnline"><span class="ic" data-icon="check"></span>恢复空闲(85%)</button>
      <button class="btn" id="rLowBat"><span class="ic" data-icon="alert-tri"></span>低电量15%</button>
      <button class="btn" id="rOffline"><span class="ic" data-icon="lock"></span>模拟离线(R05)</button>
      <button class="btn btn-primary" id="rReport"><span class="ic" data-icon="send"></span>回传近景证据</button>`
  });
  const onl = $('#rOnline'); if (onl) onl.onclick = async () => {
    if (runtimeCfg.connected) {
      await setRobotStatus(r.id, { online: 1, status: 'IDLE', battery: 85, autoReassign: false });
      await syncFromBackend();
      toast(`${r.id} 已恢复在线空闲（电量 85%，已持久化至 SQLite）`, 'ok', 2800);
    }
  };
  const low = $('#rLowBat'); if (low) low.onclick = async () => {
    if (runtimeCfg.connected) {
      const res = await setRobotStatus(r.id, { online: 1, status: 'IDLE', battery: 15, autoReassign: true });
      await syncFromBackend();
      toast(`${r.id} 电量降至 15%（低于20%阈值），触发 R04/R05 拦截校验`, 'warn', 3400);
      if (res?.data?.reassigned?.ok) toast(`已自动改派保安：${res.data.reassigned.assignee_name}`, 'ok', 3200);
    }
  };
  const off = $('#rOffline'); if (off) off.onclick = async () => {
    if (runtimeCfg.connected) {
      const res = await setRobotStatus(r.id, { online: 0, status: 'OFFLINE', autoReassign: true });
      await syncFromBackend();
      toast(`${r.id} 已写入离线状态（SQLite）：Agent 按规则 R05 改派可用保安`, 'warn', 3600);
      if (res?.data?.reassigned?.ok) toast(`R05 自动改派成功 → ${res.data.reassigned.assignee_name}`, 'ok', 3400);
      return;
    }
    r.state = '离线'; r.busy = false;
    toast(`${r.id} 已切换为离线：Agent 将改派可用保安（规则 R05）`, 'warn', 3600);
    addEvent({ time: nowTime(), type: '设备状态', icon: 'robot2', cat: 'robot', desc: `${r.id} 被标记为离线，调度改派保安复核`, src: '调度 Agent', status: '已改派', tone: 'yellow', detail: '规则 R05：机器人不可用时查询可用保安，无人可用则进入 PENDING_DISPATCH。' });
    initRobots();
  };
  const rep = $('#rReport'); if (rep) rep.onclick = async () => {
    if (!runtimeCfg.connected) return;
    const evId = AI_CASE.eventId || (WORK_ORDERS[0] && WORK_ORDERS[0].id);
    if (!evId) { toast('当前暂无活跃事件可回传证据，请先触发巡检', 'warn'); return; }
    const res = await sendRobotReport(evId, r.id);
    await syncFromBackend();
    toast(res.ok ? `${r.id} 已回传近景证据并释放待命（事件 ${evId}）` : (res.error || '回传失败'), res.ok ? 'ok' : 'err', 3200);
  };
}

/* ------------------------------ 轻量零连接耗尽实时帧刷新器 ------------------------------ */
export function attachLiveFrameLoop(imgEl, getUrl, intervalMs = 240, pauseWhenOccluded = false) {
  let stopped = false;
  let timer = null;
  let loader = null;

  const schedule = (delay) => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
  };

  const tick = () => {
    if (stopped || !imgEl || !imgEl.isConnected) return;
    if (document.hidden) { schedule(600); return; }
    if (pauseWhenOccluded) {
      const pageOpen = $('#pageRoot') && $('#pageRoot').hidden === false;
      const modalOpen = $('#modalRoot') && $('#modalRoot').childElementCount > 0;
      if (pageOpen || modalOpen) { schedule(450); return; }
    }
    const base = typeof getUrl === 'function' ? getUrl() : getUrl;
    if (!base || !base.includes('/api/video/frame/')) { schedule(1000); return; }
    const sep = base.includes('?') ? '&' : '?';
    const nextUrl = `${base}${sep}t=${Date.now()}`;
    loader = new Image();
    loader.onload = () => {
      if (!stopped && imgEl.isConnected) imgEl.src = nextUrl;
      schedule(intervalMs);
    };
    loader.onerror = () => {
      schedule(Math.max(intervalMs * 3, 900));
    };
    loader.src = nextUrl;
  };

  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (loader) { loader.onload = null; loader.onerror = null; loader = null; }
  };
}

let _dashCamStoppers = [];

/* ------------------------------ 摄像头 ------------------------------ */
function initCameras() {
  _dashCamStoppers.forEach(fn => fn());
  _dashCamStoppers = [];
  const box = $('#camGrid');
  box.innerHTML = CAMERAS.map(c => {
    const cm = (c.mode || 'RGB').toUpperCase();
    return `
    <div class="cam${c.alarm ? ' alarm' : ''}" data-cam="${c.id}">
      <div class="cam-hd">
        <b title="${c.name} · ${c.source_title || c.zone}">${c.name}</b>
        <span class="cam-on ${!c.online ? 'off' : c.alarm ? 'alarm-dot' : ''}"><i class="g"></i>${!c.online ? '离线' : c.alarm ? '异常' : '在线'}</span>
        <span class="hd-tag">${cm}</span>
      </div>
      <img src="${c.photo}" alt="${c.name}">
      <div class="cam-mode">
        <span data-mode="RGB" class="${cm === 'RGB' ? 'on' : ''}">RGB</span>
        <span data-mode="IR" class="${cm === 'IR' ? 'on' : ''}">红外</span>
        <span data-mode="LOW" class="${cm === 'LOW' ? 'on' : ''}">低照度</span>
        <span data-mode="FUSION" class="${cm === 'FUSION' ? 'on' : ''}">融合</span>
      </div>
    </div>`;
  }).join('');

  if (runtimeCfg.connected) {
    CAMERAS.forEach((c, idx) => {
      const img = box.querySelector(`.cam[data-cam="${c.id}"] img`);
      if (img && c.frame_base) {
        const stopper = attachLiveFrameLoop(
          img,
          () => `${c.frame_base}?mode=${encodeURIComponent(c.mode || 'RGB')}&source_id=${encodeURIComponent(c.source_id || '')}`,
          240 + idx * 35,
          true
        );
        _dashCamStoppers.push(stopper);
      }
    });
  }

  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const mode = e.target.closest('.cam-mode span');
      const cam = e.target.closest('.cam');
      if (!cam) return;
      const data = CAMERAS.find(x => x.id === cam.dataset.cam);
      if (!data) return;
      if (mode) { e.stopPropagation(); openCamera(data.id, mode.dataset.mode); }
      else openCamera(data.id, data.mode || 'RGB');
    });
  }
  const wall = $('#camWallBtn'); if (wall) wall.onclick = () => openPage('monitor');
}

export function openCamera(id, mode = null) {
  const c = CAMERAS.find(x => x.id === id); if (!c) return;
  const initMode = (mode || c.mode || 'RGB').toUpperCase();
  let cur = { ...c, mode: initMode };
  const idx = CAMERAS.findIndex(x => x.id === id);
  let stopLoop = null;
  const m = modal({
    title: `${c.name} · ${c.zone}`, iconName: 'cctv', width: 900, cls: 'cam-modal',
    body: ``, footer: ``,
    onClose: () => { if (stopLoop) { stopLoop(); stopLoop = null; } }
  });
  const bd = m.el.querySelector('.modal-bd');
  const srcList = runtimeCfg.videoSources || [];
  const srcOpts = srcList.map(s => `<option value="${s.source_id}"${s.source_id === c.source_id ? ' selected' : ''}>${s.title}</option>`).join('');
  bd.innerHTML = `
    <img id="cmImg" src="${c.photo}" alt="${c.name}">
    <div class="iris-sim" id="cmSim"></div>
    <div class="cm-badges">
      <span class="tag tag-red" id="cmLive"><i style="width:6px;height:6px;border-radius:50%;background:#ff5566;display:inline-block;margin-right:5px;box-shadow:0 0 8px #ff5566"></i>${runtimeCfg.connected ? '实时实景流' : '回放模式'} ${c.fps}</span>
      <span class="tag" id="cmMode">${initMode === 'IR' ? '热成像/深度' : initMode === 'FUSION' ? '多模态融合' : initMode === 'LOW' ? '低照度增强' : '可见光 RGB'}</span>
      <span class="tag">${c.position}</span>
    </div>
    <div class="cm-tools">
      <button class="btn btn-sm" data-m="RGB">RGB</button>
      <button class="btn btn-sm" data-m="IR">红外</button>
      <button class="btn btn-sm" data-m="LOW">低照度</button>
      <button class="btn btn-sm" data-m="FUSION">融合热图</button>
      ${runtimeCfg.connected ? `<button class="btn btn-sm btn-primary" id="cmRunAgent">Agent 研判本画面</button>` : ''}
    </div>
    ${runtimeCfg.connected ? `
    <div style="position:absolute;left:12px;right:12px;bottom:48px;display:flex;gap:8px;align-items:center;background:rgba(4,16,32,.88);padding:7px 10px;border-radius:6px;border:1px solid rgba(72,180,235,.4);z-index:12">
      <span style="font-size:12px;color:#8fe9ff;white-space:nowrap">切换校园场景源：</span>
      <select id="cmSrcSel" style="flex:1;min-width:0;background:#061a30;color:#e6f6ff;border:1px solid rgba(72,180,235,.45);border-radius:4px;padding:4px 8px;font-size:12px">${srcOpts}</select>
      <label class="btn btn-sm" style="margin:0;cursor:pointer;flex:0 0 auto">上传视频<input id="cmUpload" type="file" accept=".mp4,.webm,video/mp4,video/webm" hidden></label>
    </div>` : ''}
    <div class="cm-nav">
      <button class="btn btn-sm" data-prev><span class="ic" data-icon="arrow-left"></span>上一路</button>
      <span class="muted" id="cmCaption" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60%">${c.zone} · ${c.source_title || ('更新 ' + c.updated)}</span>
      <button class="btn btn-sm" data-next>下一路<span class="ic" data-icon="arrow-right"></span></button>
    </div>`;
  hydrateIcons(bd);

  const cmImg = bd.querySelector('#cmImg');
  const startModalLoop = () => {
    if (stopLoop) { stopLoop(); stopLoop = null; }
    if (runtimeCfg.connected && c.frame_base) {
      stopLoop = attachLiveFrameLoop(
        cmImg,
        () => `${c.frame_base}?mode=${encodeURIComponent(cur.mode)}&source_id=${encodeURIComponent(cur.source_id || '')}`,
        140,
        false
      );
    }
  };

  const apply = async (mm, persist = true) => {
    cur.mode = mm;
    bd.className = 'modal-bd';
    bd.parentElement.classList.toggle('ir', !runtimeCfg.connected && mm === 'IR');
    bd.parentElement.classList.toggle('low', !runtimeCfg.connected && mm === 'LOW');
    bd.querySelector('#cmMode').textContent = mm === 'IR' ? '热成像/深度 IR' : mm === 'LOW' ? '低照度增强' : mm === 'FUSION' ? '多模态融合(ACSR)' : '可见光 RGB';
    bd.querySelectorAll('.cm-tools .btn[data-m]').forEach(b => b.classList.toggle('btn-primary', b.dataset.m === mm));
    startModalLoop();
    if (persist && runtimeCfg.connected) {
      try { await switchCameraMode(c.id, mm); } catch (_) {}
    }
  };
  apply(initMode, false);
  bd.querySelectorAll('.cm-tools .btn[data-m]').forEach(b => b.onclick = () => apply(b.dataset.m, true));
  const srcSel = bd.querySelector('#cmSrcSel');
  if (srcSel) {
    srcSel.onchange = async () => {
      const sid = srcSel.value;
      try {
        const res = await switchCameraVideoSource(c.id, sid);
        if (res.code === 0) {
          c.source_id = sid;
          cur.source_id = sid;
          const cap = bd.querySelector('#cmCaption');
          if (cap) cap.textContent = `${c.zone} · ${res.data.source.title}`;
          startModalLoop();
          toast(`已切换 ${c.id} 场景视频：${res.data.source.title}`, 'ok', 2800);
          await syncFromBackend();
        }
      } catch (e) { toast('切换视频失败：' + e.message, 'err'); }
    };
  }
  const upInp = bd.querySelector('#cmUpload');
  if (upInp) {
    upInp.onchange = async () => {
      const f = upInp.files && upInp.files[0];
      if (!f) return;
      toast('正在上传并切换动态视频…', 'ok', 2000);
      try {
        const res = await uploadCameraVideo(c.id, f);
        if (res.code === 0) {
          await syncFromBackend();
          toast(`已接入现场上传视频：${f.name}`, 'ok', 3000);
          m.close();
          openCamera(c.id, cur.mode);
        }
      } catch (e) { toast('上传视频失败：' + e.message, 'err'); }
    };
  }
  const runBtn = bd.querySelector('#cmRunAgent');
  if (runBtn) {
    runBtn.onclick = async () => {
      toast(`Agent 正在抓取 ${c.id} 当前视频帧并执行多模态研判…`, 'ok', 2200);
      try {
        const res = await triggerAgentInspect({ cameraId: c.id });
        await syncFromBackend();
        toast(`巡检完成 (${res.engine_used}) · 事件: ${res.event_id || '无(仅日志)'}`, 'ok', 3600);
      } catch (e) { toast('Agent 研判失败：' + e.message, 'err'); }
    };
  }
  const step = (d) => {
    const n = (idx + d + CAMERAS.length) % CAMERAS.length;
    m.close(); openCamera(CAMERAS[n].id, CAMERAS[n].mode || 'RGB');
  };
  bd.querySelector('[data-prev]').onclick = () => step(-1);
  bd.querySelector('[data-next]').onclick = () => step(1);
  return m;
}

/* ------------------------------ AI 卡片 ------------------------------ */
function initAI() {
  const box = $('#aiFacts');
  box.innerHTML = AI_CASE.facts.map(f => `
    <li><span class="ic" data-icon="${f.icon}"></span><div><b>${f.label}</b>${f.text}</div></li>`).join('');
  hydrateIcons(box);

  $('#aiThumb').onclick = () => {
    const irSrc = (AI_CASE.ir_url ? `${AI_CASE.ir_url}&t=${Date.now()}` : null) || AI_CASE.thumb || 'assets/img/thermal.png';
    const roomLbl = AI_CASE.roomId || 'F03-R02';
    const camLbl = AI_CASE.cameraId || 'C12-F3-R02';
    modal({
      title: `${roomLbl} 多模态红外/深度证据`, iconName: 'thermal', width: 640,
      body: `<img src="${irSrc}" onerror="this.src='assets/img/thermal.png'" style="width:100%;max-height:360px;object-fit:contain;background:#02060c;border-radius:6px;border:1px solid rgba(255,110,120,.35)">
        <div class="info-box" style="margin-top:12px">证据来源：${camLbl} 热成像/深度通道（与当前演示视频源实时同步）。<br>
        ${AI_CASE.summary || '夜间限制时段检测到区域人员滞留，已触发多模态复核与 R06/R07 闭环校验。'}</div>`,
      footer: `<button class="btn" data-close-btn>关闭</button>
        <button class="btn btn-primary" id="thAppend"><span class="ic" data-icon="send"></span>查看完整研判</button>`
    });
    const b = $('#thAppend'); if (b) b.onclick = () => { closeAll(); openAiDetail(); };
  };

  $('#cardAi').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'ai-detail') openAiDetail();
    if (act === 'ai-dispatch') dispatchDialog();
    if (act === 'ai-mark') markHandled();
  });
}

function closeAll() { import('./ui.js').then(({ closeTopModal }) => closeTopModal()); }

function openAiDetail() {
  const roomLbl = AI_CASE.roomId || 'F03-R02';
  const evLbl = AI_CASE.eventId || '待巡检生成';
  const rulesLbl = (AI_CASE.rule_ids && AI_CASE.rule_ids.length) ? AI_CASE.rule_ids.join(' / ') : 'R02 / R06 / R07';
  const irSrc = (AI_CASE.ir_url ? `${AI_CASE.ir_url}&t=${Date.now()}` : null) || AI_CASE.thumb || 'assets/img/thermal.png';
  const rgbSrc = (AI_CASE.rgb_url ? `${AI_CASE.rgb_url}&t=${Date.now()}` : null) || 'assets/img/cam3_photo.png';
  const isClosed = AI_CASE.raw_status === 'CLOSED';
  const isPendingClose = AI_CASE.raw_status === 'PENDING_CLOSE';
  modal({
    title: `异常事件详情 · ${roomLbl}`, iconName: 'ai', width: 840,
    body: `<div style="display:grid;grid-template-columns:minmax(240px,290px) 1fr;gap:16px">
      <div>
        <img src="${irSrc}" onerror="this.src='assets/img/thermal.png'" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:6px;border:1px solid rgba(255,110,120,.4)">
        <img src="${rgbSrc}" onerror="this.src='assets/img/cam3_photo.png'" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:6px;margin-top:10px;border:1px solid rgba(80,160,210,.4)">
        <div class="info-box" style="margin-top:10px;font-size:12px">RGB + 红外/深度双路证据与当前摄像头 ${AI_CASE.cameraId || 'C12-F3-R02'} 实景画面严格对齐。</div>
      </div>
      <div>
        <div class="status-flow" style="margin-bottom:12px">
          <span class="sf done">已触发</span><span class="arw">›</span>
          <span class="sf ${isClosed || isPendingClose ? 'done' : 'now'}">人机复核</span><span class="arw">›</span>
          <span class="sf ${isClosed ? 'done' : isPendingClose ? 'now' : ''}">待保安确认</span><span class="arw">›</span>
          <span class="sf ${isClosed ? 'done' : ''}">已关闭</span>
        </div>
        <dl class="kv">
          <dt>事件编号</dt><dd class="mono">${evLbl}</dd>
          <dt>位置</dt><dd>${AI_CASE.floor || 'F3'} · ${roomLbl}（${AI_CASE.cameraId || 'C12-F3-R02'}）</dd>
          <dt>触发规则</dt><dd>${rulesLbl}</dd>
          <dt>多模态结论</dt><dd>${AI_CASE.summary || '夜间限制时段检测到区域人员滞留，需机器人近景补拍与保安现场核实。'}</dd>
          <dt>处置建议</dt><dd>机器人近景补证（R04）+ 授权保安现场核实后提交处理意见结案（R07）</dd>
        </dl>
        <div class="sec-t" style="margin-top:14px">Agent 处理链路</div>
        <div class="steps">
          ${(AI_CASE.timeline || []).map(s => `<div class="step ${s.done ? 'done' : ''} ${s.now ? 'now' : ''}"><b>${s.t}</b> ${s.s}</div>`).join('')}
        </div>
        <div class="sec-t">规则依据</div>
        <div class="info-box" style="font-size:12px">R01 信号质量门控；R02 夜间限制区域命中 → 生成待复核事件；
          R03 同摄像头同区域去重；R06 证据不足禁止自动结案；R07 关单须授权保安 + 处理意见。</div>
      </div>
    </div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn" id="aiD1"><span class="ic" data-icon="lock"></span>尝试未授权关单（演示 R07 拦截）</button>
      <button class="btn btn-primary" id="aiD2"><span class="ic" data-icon="user-add"></span>派发工单</button>`,
    onClose: () => {}
  });
  const d1 = $('#aiD1'); if (d1) d1.onclick = async () => {
    closeAll();
    if (runtimeCfg.connected && AI_CASE.eventId) {
      const res = await sendGuardAction({ eventId: AI_CASE.eventId, token: 'viewer-token-readonly', action: 'close' });
      await syncFromBackend();
      toast(res.ok ? '已关闭' : res.error, res.ok ? 'ok' : 'err', 4200);
      return;
    }
    toast('关闭被拦截：缺少授权保安角色与处理意见（规则 R07）', 'err', 3800);
    addEvent({ time: nowTime(), type: '规则拦截', icon: 'lock', cat: 'agent', desc: '未授权关闭请求被拦截，事件状态保持 PENDING_CLOSE', src: '后端校验', status: '已拦截', tone: 'red', detail: '规则 R07；事件状态未改变。' });
  };
  const d2 = $('#aiD2'); if (d2) d2.onclick = () => { closeAll(); dispatchDialog(); };
}

/* 派发工单对话框 */
export function dispatchDialog(presetRoom = 'F03-R02') {
  const activeOrders = WORK_ORDERS.filter(w => w.raw_status !== 'CLOSED');
  const evOpts = activeOrders.length
    ? activeOrders.map(w => `<option value="${w.id}">${w.id} · ${w.room}（${w.state}）</option>`).join('')
    : `<option value="">当前无活跃事件（请先点击顶栏「多模态Agent运行中」触发巡检）</option>`;
  const resChoices = [
    ...ROBOTS.map(r => ({ id: r.id, label: `机器人 ${r.id}（${r.online ? (r.busy ? '忙碌' : `空闲·电量${r.battery}%`) : '离线'}）`, type: 'ROBOT_VERIFY' })),
    ...PEOPLE.map(p => ({ id: p.id, label: `保安 ${p.name}（${p.online ? (p.busy ? '忙碌' : '空闲') : '离线'}）`, type: 'GUARD_HANDLE' })),
  ];
  const m = modal({
    title: '派发工单（后端实时占锁校验 R04/R05）', iconName: 'user-add', width: 580,
    body: `
      <div class="form-row"><label>目标活跃事件</label>
        <select id="dwRoom">${evOpts}</select></div>
      <div class="form-row"><label>派发对象（后端原子校验在线/空闲/电量≥20%）</label>
        <div class="radio-row" id="dwRes">
          ${resChoices.map((rc, i) => `<div class="opt${i === 0 ? ' on' : ''}" data-r="${rc.id}" data-t="${rc.type}">${rc.label}</div>`).join('')}
        </div></div>
      <div class="form-row"><label>任务说明</label>
        <textarea id="dwNote">现场核实 F03-R02 夜间异常与人员滞留情况，回传近景证据并提交处理意见。</textarea></div>
      <div class="form-err" id="dwErr"></div>`,
    footer: `<button class="btn" data-close-btn>取消</button>
      <button class="btn btn-primary" id="dwOk"><span class="ic" data-icon="send"></span>确认派发</button>`
  });
  let res = resChoices[0]?.id || 'R-01', taskType = resChoices[0]?.type || 'ROBOT_VERIFY';
  m.el.querySelectorAll('#dwRes .opt').forEach(o => o.onclick = () => {
    m.el.querySelectorAll('#dwRes .opt').forEach(x => x.classList.remove('on'));
    o.classList.add('on'); res = o.dataset.r; taskType = o.dataset.t;
  });
  m.el.querySelector('#dwOk').onclick = async () => {
    const evId = m.el.querySelector('#dwRoom').value;
    const note = m.el.querySelector('#dwNote').value;
    const err = m.el.querySelector('#dwErr');
    if (runtimeCfg.connected) {
      if (!evId) {
        err.textContent = '暂无活跃事件，请先点击顶栏「多模态Agent运行中」或监控画面触发一次巡检！';
        err.classList.add('show');
        return;
      }
      const resp = await dispatchBackendTask({ eventId: evId, resourceId: res, taskType, note });
      if (resp.code !== 0) {
        err.textContent = '后端校验拦截：' + resp.message;
        err.classList.add('show');
        toast(resp.message, 'err', 3600);
        return;
      }
      m.close();
      toast(`派单成功：${resp.data.task_id} → ${resp.data.assignee_name}（规则 ${resp.data.rule_id}）`, 'ok', 3000);
      await syncFromBackend();
      return;
    }
    m.close();
    toast(`工单已派发至 ${res}`, 'ok', 2600);
  };
}

function markHandled() {
  if (runtimeCfg.connected) {
    if (!AI_CASE.eventId) {
      openAgentConsole();
      return;
    }
    confirmBox({
      title: '授权保安提交核实与结案（规则 R07）', okText: '以保安李娜身份提交并关闭',
      text: `当前事件 <b>${AI_CASE.eventId}</b>（状态：${AI_CASE.raw_status}）。<br><br>将调用后端真实接口校验 R06 证据完整性与 R07 保安权限，并写入 SQLite 数据库。<br>处理意见：现场核实为已登记加班教研人员，设备运行正常。`
    }).then(async ok => {
      if (!ok) return;
      const s1 = await sendGuardAction({
        eventId: AI_CASE.eventId,
        token: 'guard-token-lina',
        action: 'submit_result',
        comment: '现场核实为已登记加班教研人员，设备运行正常',
      });
      if (!s1.ok) { toast(s1.error || '提交失败', 'err', 3800); await syncFromBackend(); return; }
      const s2 = await sendGuardAction({ eventId: AI_CASE.eventId, token: 'guard-token-lina', action: 'close' });
      await syncFromBackend();
      toast(s2.ok ? `事件 ${AI_CASE.eventId} 已由授权保安合法结案并归档 SQLite` : (s2.error || '关单被拦截'), s2.ok ? 'ok' : 'err', 3800);
    });
    return;
  }
  if (state.aiMarked) { toast('该事件已标记处理', 'warn'); return; }
  confirmBox({
    title: '标记处理', okText: '提交处理意见',
    text: '提交后事件进入 <b>PENDING_CLOSE</b>，仍需授权保安填写处理意见后方可关闭（规则 R07）。'
  }).then(ok => {
    if (!ok) return;
    state.aiMarked = true;
    toast('已标记处理，等待授权保安关闭工单', 'ok', 3000);
  });
}

/* ------------------------------ 统计 ------------------------------ */
function initStats() {
  const box = $('#statList');
  box.innerHTML = STAT_ITEMS.map(s => `
    <div class="stat-row ${s.cls}" data-stat="${s.key}">
      <span class="ic" data-icon="${s.icon}"></span>
      <span class="s-label">${s.label}</span>
      <span class="s-val"><b>${s.value}</b><i>项</i></span>
    </div>`).join('');
  hydrateIcons(box);
  ringSet($('#closeRing'), SUMMARY.closedLoop);
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', e => {
      const row = e.target.closest('.stat-row');
      if (row) openStatDetail(row.dataset.stat);
    });
  }
}

function openStatDetail(key) {
  const map = {
    abnormal: { t: '异常事件', list: state.events.filter(e => e.cat === 'alarm'), note: '检测到区域/设备异常并进入人工复核' },
    warning: { t: '预警事件', list: state.events.filter(e => e.tone === 'yellow'), note: '阈值触发但未构成违规' },
    handled: { t: '已处理事件', list: state.events.filter(e => e.cat === 'order'), note: '已生成工单并完成处置' },
    auto: { t: '自动闭环事件', list: state.events.filter(e => e.cat === 'system'), note: '规则命中后自动处理，无需人工介入' }
  };
  const cfg = map[key] || map.abnormal;
  drawer({
    title: cfg.t, sub: `${cfg.list.length} 条记录`, iconName: 'chart2',
    body: `<div class="info-box" style="margin-bottom:12px">${cfg.note}</div>
      ${cfg.list.map(e => `<div class="list-row" data-t="${e.time}">
        <span class="ic" data-icon="${e.icon}"></span>
        <div class="lr-main"><b>${e.type} · ${e.time}</b><em>${e.desc}</em></div>
        <span class="tag tag-cyan">${e.status}</span></div>`).join('') || '<div class="muted">暂无记录</div>'}`,
    footer: `<button class="btn" data-close-btn>关闭</button>`
  });
  $$('#drawerRoot .list-row').forEach(r => r.onclick = () => {
    const ev = state.events.find(e => e.time === r.dataset.t);
    if (ev) openEventDetail(ev);
  });
}

/* ------------------------------ 时间轴 ------------------------------ */
function renderTimeline() {
  const list = state.tlFilter === 'all' ? state.events : state.events.filter(e => e.cat === state.tlFilter);
  const box = $('#tlBody');
  box.innerHTML = list.map((e, i) => `
    <div class="tl-row" data-i="${i}" data-time="${e.time}">
      <span class="t-time">${e.time}</span>
      <span class="t-type"><span class="ic" data-icon="${e.icon}"></span>${e.type}</span>
      <span class="t-desc">${e.desc}</span>
      <span class="t-src">${e.src}</span>
      <span class="t-st"><i class="tag ${e.tone === 'red' ? 'tag-red' : e.tone === 'yellow' ? 'tag-yellow' : e.tone === 'green' ? 'tag-green' : 'tag-cyan'}">${e.status}</i></span>
    </div>`).join('');
  hydrateIcons(box);
}

function initTimeline() {
  renderTimeline();
  $('#tlFilters').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    state.tlFilter = c.dataset.f;
    $$('#tlFilters .chip').forEach(x => x.classList.toggle('active', x === c));
    renderTimeline();
  });
  $('#tlBody').addEventListener('click', e => {
    const row = e.target.closest('.tl-row'); if (!row) return;
    const ev = state.events.find(x => x.time === row.dataset.time && x.desc === row.children[2].textContent) ||
      state.events[+row.dataset.i];
    if (ev) openEventDetail(ev);
  });
  $('#tlExport').addEventListener('click', () => {
    const rows = [['时间', '事件类型', '事件描述', '来源', '状态']]
      .concat(state.events.map(e => [e.time, e.type, e.desc, e.src, e.status]));
    const csv = '\uFEFF' + rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `巡检操作日志_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('操作日志已导出 CSV', 'ok');
  });
}

function openEventDetail(ev) {
  modal({
    title: `${ev.type} · ${ev.time}`, iconName: ev.icon, width: 640,
    body: `<div class="status-flow" style="margin-bottom:12px">
        <span class="sf done">${ev.type}</span><span class="arw">›</span>
        <span class="sf now">${ev.status}</span>
      </div>
      <dl class="kv">
        <dt>事件描述</dt><dd>${ev.desc}</dd>
        <dt>来源</dt><dd>${ev.src}</dd>
        <dt>分类</dt><dd>${{ order: '工单', agent: 'Agent 融合分析', alarm: '异常识别', robot: '人机协同', system: '系统' }[ev.cat] || ev.cat}</dd>
        <dt>详情</dt><dd>${ev.detail || '—'}</dd>
      </dl>
      <div class="sec-t" style="margin-top:14px">工具调用记录（trace）</div>
      <div class="info-box mono" style="font-size:12px;line-height:1.8">
        trace_id=${ev.trace_id || ('TR-' + ev.time.replace(/:/g, ''))}${ev.event_id ? ` · event_id=${ev.event_id}` : ''}<br>
        tool=${ev.raw_tool || ev.type} · rules=${(ev.rule_ids && ev.rule_ids.length) ? ev.rule_ids.join('/') : 'R01–R07'}<br>
        state=${ev.before_state || '—'} → ${ev.after_state || ev.status}
      </div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn btn-primary" id="evCopy"><span class="ic" data-icon="clipboard"></span>复制追踪编号</button>`
  });
  const b = $('#evCopy'); if (b) b.onclick = () => {
    navigator.clipboard?.writeText(ev.event_id || ev.trace_id || `EV-${ev.time.replace(/:/g, '')}`).catch(() => {});
    toast('追踪编号已复制', 'ok', 1600);
  };
}

/* ------------------------------ 事件写入 ------------------------------ */
export function addEvent(ev) {
  state.events.unshift(ev);
  renderTimeline();
  const first = $('#tlBody .tl-row');
  if (first) first.classList.add('flash');
}

export function nowTime() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ------------------------------ 工单详情 ------------------------------ */
export function openWorkOrder(id) {
  const wo = WORK_ORDERS.find(w => w.id === id) || WORK_ORDERS[0];
  drawer({
    title: wo.id, sub: `${wo.type} · ${wo.state}`, iconName: 'clipboard-list',
    body: `<div class="status-flow" style="margin-bottom:14px">
        <span class="sf done">生成</span><span class="arw">›</span>
        <span class="sf ${wo.state === '已关闭' ? 'done' : 'now'}">${wo.state}</span><span class="arw">›</span>
        <span class="sf ${wo.state === '已关闭' ? 'done' : ''}">关闭</span>
      </div>
      <dl class="kv">
        <dt>关联事件</dt><dd class="mono">${wo.event}</dd>
        <dt>位置</dt><dd>${wo.floor} · ${wo.room}（示意房间）</dd>
        <dt>派发对象</dt><dd>${wo.owner}</dd>
        <dt>生成时间</dt><dd>${wo.created}</dd>
        <dt>规则依据</dt><dd>${wo.rule}</dd>
        <dt>说明</dt><dd>${wo.note}</dd>
      </dl>
      <div class="sec-t" style="margin-top:16px">执行记录</div>
      <div class="steps">
        <div class="step done"><b>事件生成</b><em>${wo.created} · Agent 工具链完成</em></div>
        <div class="step ${wo.state !== '待处理' ? 'done' : 'now'}"><b>资源派发</b><em>${wo.owner}</em></div>
        <div class="step ${wo.state === '已关闭' ? 'done' : ''}"><b>人工确认并关闭</b><em>${wo.state === '已关闭' ? '处理意见已写入' : '等待授权保安提交处理意见（R07）'}</em></div>
      </div>`,
    footer: `<button class="btn" data-close-btn>关闭</button>
      <button class="btn" id="woAppend"><span class="ic" data-icon="download"></span>导出证据包</button>
      <button class="btn btn-primary" id="woClose"><span class="ic" data-icon="check"></span>提交处理意见</button>`
  });
  const c = $('#woClose'); if (c) c.onclick = () => {
    confirmBox({ title: '提交处理意见', okText: '提交并关闭',
      text: `工单 <b>${wo.id}</b>：提交后将校验操作者角色与处理意见完整性（规则 R07）。<br><br>处理意见：已现场核实，设备温度恢复正常，人员为授权维护人员。` })
      .then(ok => {
        if (!ok) return;
        wo.state = '已关闭';
        toast(`工单 ${wo.id} 已关闭，证据与日志已归档`, 'ok', 3000);
        addEvent({ time: nowTime(), type: '工单关闭', icon: 'check-circle', cat: 'order', desc: `工单 #${wo.id} 已由保安提交处理意见并关闭`, src: '保安 李娜', status: '已关闭', tone: 'green', detail: '状态 PENDING_CLOSE → CLOSED；证据引用与日志已写入本地库。' });
      });
  };
  const a = $('#woAppend'); if (a) a.onclick = () => toast('证据包（图片 + JSON 日志）已打包下载', 'ok');
}

/* ------------------------------ 后端实时同步引擎 ------------------------------ */
function replaceArray(arr, next) {
  arr.length = 0;
  next.forEach(x => arr.push(x));
}

let _lastCamStreamSig = '';
export async function syncFromBackend() {
  try {
    const data = await fetchOverview();
    Object.assign(SUMMARY, data.summary || {});
    replaceArray(FLOORS, enrichFloors(data.floors || []));
    replaceArray(PEOPLE, data.personnel || []);
    replaceArray(ROBOTS, data.robots || []);
    replaceArray(CAMERAS, data.cameras || []);
    replaceArray(WORK_ORDERS, data.work_orders || []);
    replaceArray(RESOURCES, [
      ...ROBOTS.map(r => ({ id: r.id, kind: 'robot', name: `巡检机器人 ${r.id}`, online: r.online, busy: r.busy, pos: r.task, extra: `电量 ${r.battery}%` })),
      ...PEOPLE.map(p => ({ id: p.id, kind: 'guard', name: `保安 ${p.name}`, online: p.online, busy: p.busy, pos: p.area, extra: p.state })),
    ]);
    Object.assign(AI_CASE, data.ai_case || {});
    if (data.events && data.events.length) {
      state.events = data.events;
    }

    const sysTxt = $('#sysStatusTxt');
    if (sysTxt) sysTxt.textContent = '实时后端在线';
    const agTxt = $('#agentBtnTxt');
    if (agTxt) agTxt.textContent = '多模态Agent运行中';
    const demoTxt = $('#navDemoTxt');
    if (demoTxt) demoTxt.textContent = '联调模式';

    // 更新统计数组
    STAT_ITEMS[0].value = SUMMARY.abnormal;
    STAT_ITEMS[1].value = SUMMARY.warning;
    STAT_ITEMS[2].value = SUMMARY.handled;
    STAT_ITEMS[3].value = SUMMARY.autoClosed;

    // 刷新各核心卡片 UI
    $('#ovTasks').textContent = SUMMARY.tasksToday;
    $('#ovAlerts').textContent = SUMMARY.alertsPending;
    const navBadge = $('.nav-item[data-nav="events"] .nav-badge');
    if (navBadge) {
      navBadge.textContent = SUMMARY.alertsPending;
      navBadge.style.display = SUMMARY.alertsPending > 0 ? '' : 'none';
    }
    ringSet($('#ovRing'), SUMMARY.completion);
    initFloors();
    scene.renderFloorPanel?.();
    initPeople();
    initRobots();
    initStats();
    renderTimeline();

    // 仅在视频源或模式变化时重建监控视频流 DOM，避免闪烁重连
    const camSig = CAMERAS.map(c => `${c.id}:${c.source_id}:${c.mode}:${c.alarm}`).join('|');
    if (camSig !== _lastCamStreamSig) {
      _lastCamStreamSig = camSig;
      initCameras();
    }

    // 刷新 AI 分析卡片
    $('#aiTitle').textContent = AI_CASE.title;
    $('#aiTag').textContent = AI_CASE.tag;
    const thumbImg = $('#aiThumb img');
    if (thumbImg && AI_CASE.thumb) thumbImg.src = AI_CASE.thumb;
    $('#aiFacts').innerHTML = (AI_CASE.facts || []).map(f => `
      <li><span class="ic" data-icon="${f.icon}"></span><div><b>${f.label}</b>${f.text}</div></li>`).join('');
    hydrateIcons($('#cardAi'));
    hydrateIcons($('#cardPeople'));
    hydrateIcons($('#cardRobots'));
  } catch (err) {
    // 后端未启动时保持静态离线演示，不报错中断
    console.warn('Backend sync skipped (offline demo mode):', err.message);
  }
}

/* ------------------------------ 初始化 ------------------------------ */
async function init() {
  scaleStage();
  hydrateIcons();
  initHeader();
  initNav();
  initOverview();
  initFloors();
  initPeople();
  initRobots();
  initCameras();
  initAI();
  initStats();
  initTimeline();
  initScene(state, { selectFloor, openCamera, toast, addEvent, nowTime });
  applyTheme(getTheme(), false);
  initPages({
    state, selectFloor, openCamera, openWorkOrder, dispatchDialog, toast, addEvent, nowTime,
    openPerson, openRobot, syncFromBackend, openAgentConsole, attachLiveFrameLoop
  });

  // 接入真实后端与局域网 WebSocket 广播
  await syncFromBackend();
  if (runtimeCfg.connected) {
    toast(`已接入实时后端 (${runtimeCfg.lanIp}) · 动态校园实景流与 SQLite 同步就绪`, 'ok', 2800);
    connectMonitorWS(() => { syncFromBackend(); });
  }

  // 全局快捷键：优先关闭最顶层弹窗/抽屉，再关闭全屏工作台
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      import('./ui.js').then(m => {
        if (!m.closeTopModal() && $('#pageRoot').hidden === false) {
          import('./pages.js').then(p => p.closePage());
        }
      });
      return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    if (e.key === 'r' || e.key === 'R') { scene.resetView(); toast('视图已复位', 'ok', 1200); }
    if (e.key >= '1' && e.key <= '6') { selectFloor('F' + e.key); }
  });

  console.info('%c 深圳河套学院人机摄协同巡检 Agent · 前后端联调已启动 ', 'background:#0b2d4c;color:#8fe9ff;padding:3px 8px;border-radius:3px');
}

document.addEventListener('DOMContentLoaded', init);

export function openAiDetailPublic() { openAiDetail(); }
export { state as appState };
