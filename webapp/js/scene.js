/* =====================================================================
   中央真实三维建筑视口控制器（主页直嵌 Three.js + 实时 3D 浮标 + 平面图 + 数据视图）
   ===================================================================== */
import { hydrateIcons, icon } from './icons.js';
import { $, $$, h, modal, drawer, toast } from './ui.js';
import { FLOORS, CAMERAS, ROBOTS, PEOPLE, FLOOR_META, AI_CASE, SUMMARY } from './data.js';
import { BUILDING } from './building.js';
import { createViewer } from './three-view.js';
import { runRobotViewAcsr, triggerAgentInspect, runtimeCfg } from './api.js';

const FLOOR_ID_TO_NODE = {
  F1: 'FLOOR_01', F2: 'FLOOR_02', F3: 'FLOOR_03',
  F4: 'FLOOR_04', F5: 'FLOOR_05', F6: 'FLOOR_06', B1: 'FLOOR_B1'
};
const NODE_TO_FLOOR_ID = {
  FLOOR_01: 'F1', FLOOR_02: 'F2', FLOOR_03: 'F3',
  FLOOR_04: 'F4', FLOOR_05: 'F5', FLOOR_06: 'F6', FLOOR_B1: 'B1'
};

export const scene = {
  state: null,
  viewer: null,
  resetView() {},
  onFloorChange() {},
  setView() {},
  reattachHome() {}
};

export function initScene(state, api) {
  scene.state = state;
  scene.api = api;

  const card = $('#cardScene');
  const host = $('#scene3dHost');
  const labelsEl = $('#sceneLabels');
  const pop = $('#objPop');

  /* ---------- 1. 楼层选择面板 ---------- */
  const renderFloorPanel = () => {
    const fpList = $('#fpList');
    fpList.innerHTML = FLOORS.map(f => `
      <div class="fp-item${f.id === state.floor ? ' active' : ''}" data-floor="${f.id}" title="${f.centers || f.zone}">
        <span class="fp-id">${f.id}</span>
        <span class="fp-name">${f.shortZone || f.zone}</span>
        <i class="fp-dot ${f.state !== 'clear' ? f.state : ''}"></i>
      </div>`).join('');
  };
  renderFloorPanel();
  scene.renderFloorPanel = renderFloorPanel;

  $('#fpList').addEventListener('click', e => {
    const it = e.target.closest('.fp-item');
    if (it) api.selectFloor(it.dataset.floor);
  });
  $('#fpToggle').onclick = () => $('#floorPanel').classList.toggle('collapsed');

  /* ---------- 2. 实时 3D 投影浮标 DOM 池 ---------- */
  const labelNodes = new Map();

  function updateProjectedLabels(items) {
    if (state.view !== 'model') return;
    items.forEach(item => {
      let el = labelNodes.get(item.id);
      if (!el) {
        if (item.kind === 'room') {
          el = h('button', {
            class: `s3d-tag ${item.tone || ''}`,
            dataset: { kind: 'room', id: item.id }
          }, `<i class="dot-i"></i><b>${item.id}</b><span>${item.label}</span>`);
        } else {
          const ic = item.kind === 'cam' ? 'cctv' : item.kind === 'robot' ? 'robot' : item.kind === 'night_ev' ? 'alert-tri' : 'user';
          const extra = item.tone === 'abnormal' ? ' alarm' : '';
          el = h('button', {
            class: `s3d-pin ${item.kind}${extra}`,
            dataset: { kind: item.kind, id: item.id },
            title: item.label
          }, `<span class="ic" data-icon="${ic}"></span><span>${item.label}</span>`);
          hydrateIcons(el);
        }
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (item.kind === 'room') openRoomCard(roomOf(item.id), el);
          else if (item.kind === 'cam') api.openCamera(item.id);
          else if (item.kind === 'night_ev') viewer.jumpRobotToEvent(item.eventKey);
          else if (item.kind === 'robot') import('./app.js').then(m => m.openRobot(item.id));
          else if (item.kind === 'guard') import('./app.js').then(m => m.openPerson(item.id));
        });
        labelsEl.appendChild(el);
        labelNodes.set(item.id, el);
      }

      if (!item.visible) {
        if (el.dataset.vis !== '0') {
          el.style.display = 'none';
          el.dataset.vis = '0';
        }
      } else {
        if (el.dataset.vis !== '1') {
          el.style.display = '';
          el.dataset.vis = '1';
        }
        const rx = Math.round(item.x * 2) / 2;
        const ry = Math.round(item.y * 2) / 2;
        const key = `${rx},${ry}`;
        if (el.dataset.pos !== key) {
          el.dataset.pos = key;
          const yShift = item.kind === 'room' ? '-100%' : '-50%';
          el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, ${yShift})`;
        }
      }
    });
  }

  /* ---------- 3. 创建主页真实 Three.js 建筑查看器 ---------- */
  const homeCallbacks = {
    onSelect: (floorNodeName) => {
      const fid = NODE_TO_FLOOR_ID[floorNodeName];
      if (fid && fid !== state.floor && FLOORS.some(f => f.id === fid)) {
        api.selectFloor(fid, true);
      }
    },
    onPick: ({ room, floor }) => {
      if (room) {
        const rid = room.replace('ROOM_', '').replace(/_/g, '-');
        const info = roomOf(rid);
        openRoomCard(info, null);
      }
    },
    onCompass: (azimuth) => {
      const needle = $('#compass .needle');
      if (needle) needle.style.transform = `rotate(${(azimuth * 180 / Math.PI).toFixed(1)}deg)`;
    },
    onInteract: (active) => {
      labelsEl.classList.toggle('is-orbiting', !!active);
    },
    onProject: updateProjectedLabels,
    onRobotEncounter: (ev) => handleNightEncounter(ev)
  };

  const viewer = createViewer(host, {
    explode: false,
    slice: false,
    ...homeCallbacks
  });
  scene.viewer = viewer;

  viewer.ready.then(() => {
    $('#sceneLoading')?.remove();
    viewer.setSelected(FLOOR_ID_TO_NODE[state.floor] || 'FLOOR_03', true);
    viewer.setLayers({
      route: !!state.tools.route,
      cameras: !!state.tools.cameras,
      robots: !!state.tools.robots,
      guards: !!state.tools.guards
    });
  }).catch(err => {
    console.error('3D 模型加载失败:', err);
    const ld = $('#sceneLoading');
    if (ld) {
      ld.innerHTML = `<div style="text-align:center;max-width:340px;line-height:1.7">
        <div style="color:#f7a2ac;font-weight:600;margin-bottom:6px">三维建筑模型加载失败</div>
        <div style="font-size:11.5px;color:#9eb5cc">请通过本地 HTTP 服务打开本页（不要使用 file://），确保 <span class="num">assets/hetau_teaching_building.glb</span> 可访问。</div>
        <button class="btn btn-sm btn-primary" id="fallbackPlanBtn" style="margin-top:10px">切换至楼层平面图</button>
      </div>`;
      ld.querySelector('#fallbackPlanBtn').onclick = () => setView('plan');
    }
  });

  scene.reattachHome = () => {
    viewer.attach(host, homeCallbacks);
    viewer.setActive(state.view === 'model');
    viewer.setSelected(FLOOR_ID_TO_NODE[state.floor] || 'FLOOR_03', true);
    viewer.setExplode(!!state.tools.explode);
    viewer.setSlice(!!state.tools.slice);
    viewer.setLayers({
      route: !!state.tools.route,
      cameras: !!state.tools.cameras,
      robots: !!state.tools.robots,
      guards: !!state.tools.guards
    });
  };

  /* ---------- 4. 控制器按钮（真实联动 3D 相机） ---------- */
  $('#zoomIn').onclick = () => viewer.zoomBy(0.84);
  $('#zoomOut').onclick = () => viewer.zoomBy(1.18);
  $('#viewReset').onclick = () => { viewer.resetCamera(); toast('三维视角已复位', 'ok', 1300); };
  $('#compass').onclick = () => { viewer.orientNorth(); toast('已校准至南向正视视角', 'ok', 1300); };
  $('#viewTwinFull').onclick = () => import('./pages.js').then(m => m.openPage('twin', { explode: !!state.tools.explode }));
  scene.resetView = () => viewer.resetCamera();

  /* ---------- 5. 楼层联动 ---------- */
  scene.onFloorChange = (id, fromViewer = false) => {
    $$('.fp-item').forEach(el => el.classList.toggle('active', el.dataset.floor === id));
    if (!fromViewer && viewer && FLOOR_ID_TO_NODE[id]) {
      viewer.setSelected(FLOOR_ID_TO_NODE[id], true);
    }
    if (state.view === 'plan') renderPlan(id);
    if (state.view === 'chart') renderCharts(id);
    hidePop();
  };

  /* ---------- 6. 视图切换（三维模型 / 楼层平面 / 数据视图） ---------- */
  $$('#viewTabs .vt').forEach(btn => btn.onclick = () => setView(btn.dataset.view));

  function setView(v) {
    state.view = v;
    $$('#viewTabs .vt').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    const alt = $('#sceneAlt');
    const tools = $('#sceneTools');
    if (v === 'model') {
      card.classList.remove('alt-view');
      alt.hidden = true;
      if (tools) tools.style.display = '';
      viewer.setActive(true);
    } else {
      card.classList.add('alt-view');
      alt.hidden = false;
      if (tools) tools.style.display = 'none';
      viewer.setActive(false);
      if (v === 'plan') renderPlan(state.floor); else renderCharts(state.floor);
    }
    hidePop();
  }
  scene.setView = setView;

  /* ---------- 7. 平面图（修复 F3 -> F03 ID 映射 + 正确表达回字形中央庭院） ---------- */
  function renderPlan(floorId) {
    const alt = $('#sceneAlt');
    const srcId = (FLOORS.find(x => x.id === floorId) || {}).src || floorId.replace(/^F(\d)$/, 'F0$1');
    const fl = BUILDING.floors.find(f => f.id === srcId) || BUILDING.floors[2];
    const meta = FLOOR_META[floorId] || {};
    const W = BUILDING.extent.w, D = BUILDING.extent.d;

    const stateOf = r => {
      if (r.id === 'F03-R02') return 'abnormal';
      if (r.id === 'F04-R01') return 'warning';
      if (fl.id === 'F03' && r.id === 'F03-R01') return 'inspecting';
      if (fl.id === 'F04' && r.id === 'F04-R02') return 'inspecting';
      return 'clear';
    };

    const rooms = fl.rooms.map(r => {
      const x0 = Math.max(-W / 2, r.cx - r.w / 2), x1 = Math.min(W / 2, r.cx + r.w / 2);
      // 修正北向：manifest Y 向上，SVG Y 向下，取反保持与 3D 南入口在下一致
      const svgCy = -r.cy;
      const y0 = Math.max(-D / 2, svgCy - r.d / 2), y1 = Math.min(D / 2, svgCy + r.d / 2);
      return { ...r, x: x0, y: y0, rw: x1 - x0, rd: y1 - y0 };
    });

    alt.innerHTML = `
      <div class="plan-head">
        <b>${floorId} · ${meta.zone || fl.zone}</b>
        <span>${meta.centers ? meta.centers + ' · ' : ''}功能示意平面 · 共 ${fl.rooms.length} 间</span>
      </div>
      <div class="plan-wrap">
        <svg class="plan-svg" viewBox="-84 -57 168 114" preserveAspectRatio="xMidYMid meet">
          <rect class="plan-outline" x="${-W / 2}" y="${-D / 2}" width="${W}" height="${D}" fill="rgba(12,28,46,.68)" stroke="rgba(108,184,240,.52)" stroke-width="0.7"/>
          <rect class="plan-corridor" x="-40" y="-21" width="80" height="42" rx="1"/>
          <rect class="plan-courtyard" x="-34" y="-13.5" width="68" height="27" rx="1.5"/>
          <text x="0" y="0.6" class="plan-label" text-anchor="middle" style="font-size:3.6px;fill:var(--c-green);opacity:.9">中央生态庭院（回字形通高）</text>
          ${rooms.map(r => `
            <g class="plan-room-g" data-room="${r.id}">
              <rect class="plan-room ${stateOf(r)}" x="${r.x}" y="${r.y}" width="${r.rw}" height="${r.rd}"/>
              <text class="plan-label" x="${r.x + 1.8}" y="${r.y + 5.2}" style="font-size:3.8px;font-weight:600">${r.id}</text>
              <text class="plan-label" x="${r.x + 1.8}" y="${r.y + 9.6}" style="font-size:3.1px;opacity:.78">${r.name}</text>
            </g>`).join('')}
          <text x="0" y="${D / 2 + 5.5}" class="plan-label" text-anchor="middle" style="font-size:3.2px;fill:var(--c-text-3)">▲ 南侧主入口（红棉道 6 号）</text>
        </svg>
      </div>
      <div class="plan-legend">
        <span><i style="background:#195942;border:1px solid #48c78e"></i>正常</span>
        <span><i style="background:#1c5484;border:1px solid #6cb8f0"></i>巡检中</span>
        <span><i style="background:#6c4f17;border:1px solid #e9b75b"></i>预警</span>
        <span><i style="background:#741c2a;border:1px solid #ef6978"></i>异常</span>
      </div>`;

    alt.querySelectorAll('.plan-room-g').forEach(g => {
      g.addEventListener('click', () => {
        const r = fl.rooms.find(x => x.id === g.dataset.room);
        openRoomCard({ ...r, floor: floorId }, null);
      });
    });
    hydrateIcons(alt);
  }

  /* ---------- 8. 数据视图 ---------- */
  function renderCharts() {
    const alt = $('#sceneAlt');
    const bars = FLOORS.map(f => ({ k: f.id, v: f.progress, s: f.state }));
    const maxW = 196;
    const trend = [2, 4, 3, 6, 5, 8, 4, 7, 3, 5, 6, 4, 9, 5, 3];
    alt.innerHTML = `
      <div class="chart-wrap">
        <div class="chart-box">
          <h4>${icon('chart2')} 楼层巡检完成率 <em>%</em></h4>
          <svg viewBox="0 0 240 120" preserveAspectRatio="none">
            ${bars.map((b, i) => `
              <text x="4" y="${14 + i * 18}" fill="var(--c-text-2)" font-size="8">${b.k}</text>
              <rect x="24" y="${7 + i * 18}" width="${maxW * 0.74}" height="6" rx="3" fill="var(--c-bar-track, #1c2e45)"/>
              <rect x="24" y="${7 + i * 18}" width="${maxW * 0.74 * b.v / 100}" height="6" rx="3"
                fill="${b.s === 'abnormal' ? 'var(--c-red)' : b.s === 'warning' ? 'var(--c-yellow)' : 'var(--c-green)'}"/>
              <text x="${24 + maxW * 0.74 + 5}" y="${13 + i * 18}" fill="var(--c-text)" font-size="8">${b.v}%</text>`).join('')}
          </svg>
        </div>
        <div class="chart-box">
          <h4>${icon('analytics')} 今日事件量（按小时） <em>条</em></h4>
          <svg viewBox="0 0 240 120" preserveAspectRatio="none">
            ${trend.map((v, i) => {
              const x = 6 + i * 15.4, hgt = v * 7.2;
              return `<rect x="${x}" y="${100 - hgt}" width="9.5" height="${hgt}" rx="2" fill="url(#g1)"/>
                      <text x="${x + 4.8}" y="112" fill="var(--c-text-3)" font-size="6.5" text-anchor="middle">${i + 8}h</text>`;
            }).join('')}
            <defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="#56a7ef"/><stop offset="1" stop-color="#1d5ea8"/></linearGradient></defs>
          </svg>
        </div>
        <div class="chart-box">
          <h4>${icon('merge')} 事件来源分布 <em>今日</em></h4>
          <svg viewBox="0 0 240 120">
            <circle cx="62" cy="60" r="39" fill="none" stroke="var(--c-bar-track, #1c2e45)" stroke-width="14"/>
            <circle cx="62" cy="60" r="39" fill="none" stroke="var(--c-green)" stroke-width="14" stroke-dasharray="92 245" transform="rotate(-90 62 60)"/>
            <circle cx="62" cy="60" r="39" fill="none" stroke="var(--c-yellow)" stroke-width="14" stroke-dasharray="61 245" stroke-dashoffset="-92" transform="rotate(-90 62 60)"/>
            <circle cx="62" cy="60" r="39" fill="none" stroke="var(--c-accent)" stroke-width="14" stroke-dasharray="61 245" stroke-dashoffset="-153" transform="rotate(-90 62 60)"/>
            <circle cx="62" cy="60" r="39" fill="none" stroke="var(--c-red)" stroke-width="14" stroke-dasharray="31 245" stroke-dashoffset="-214" transform="rotate(-90 62 60)"/>
            <text x="62" y="57" fill="var(--c-text)" font-size="14" font-weight="600" text-anchor="middle">26</text>
            <text x="62" y="70" fill="var(--c-text-3)" font-size="7" text-anchor="middle">事件总数</text>
            ${[['视频', 'var(--c-accent)', 10], ['红外', 'var(--c-yellow)', 6], ['机器人', 'var(--c-green)', 7], ['人工', 'var(--c-red)', 3]].map(([n, c, v], i) =>
              `<rect x="124" y="${28 + i * 18}" width="8" height="8" fill="${c}" rx="2"/>
               <text x="137" y="${36 + i * 18}" fill="var(--c-text-2)" font-size="9">${n} ${v}</text>`).join('')}
          </svg>
        </div>
        <div class="chart-box">
          <h4>${icon('clock')} 处置时长（分钟） <em>近 7 天</em></h4>
          <svg viewBox="0 0 240 120" preserveAspectRatio="none">
            <polyline points="10,70 44,52 78,60 112,38 146,44 180,30 214,36" fill="none" stroke="var(--c-accent)" stroke-width="2"/>
            ${[[10, 70], [44, 52], [78, 60], [112, 38], [146, 44], [180, 30], [214, 36]].map(([x, y]) =>
              `<circle cx="${x}" cy="${y}" r="2.6" fill="var(--c-surface)" stroke="var(--c-accent)" stroke-width="1.6"/>`).join('')}
            <line x1="6" y1="100" x2="234" y2="100" stroke="var(--c-divider)"/>
            ${['一', '二', '三', '四', '五', '六', '日'].map((d, i) =>
              `<text x="${10 + i * 34}" y="112" fill="var(--c-text-3)" font-size="7" text-anchor="middle">${d}</text>`).join('')}
          </svg>
        </div>
      </div>`;
    hydrateIcons(alt);
  }

  /* ---------- 9. 房间检索与浮层卡片 ---------- */
  function roomOf(id) {
    for (const f of BUILDING.floors) {
      const r = f.rooms.find(x => x.id === id);
      if (r) return { ...r, floor: f.id.replace('F0', 'F') };
    }
    return { id, name: '房间', floor: 'F3' };
  }
  scene.roomOf = roomOf;

  function hidePop() { pop.hidden = true; }
  scene.hidePop = hidePop;

  function openRoomCard(room, anchorEl) {
    if (!room) return;
    const isAb = room.id === 'F03-R02';
    const isWarn = room.id === 'F04-R01';
    pop.hidden = false;
    pop.innerHTML = `
      <div class="op-hd">
        <b>${room.id}</b><span class="op-name">${room.name}</span>
        <button class="op-x" data-close-pop><span class="ic" data-icon="close"></span></button>
      </div>
      <div class="op-rows">
        <div><span>房间类型</span><b>${({ LAB: '实验室', OFFICE: '办公室', MEETING: '研讨室', COMMON: '公共空间', CLASSROOM: '智慧教室', HALL: '大厅' })[room.type] || '空间'}</b></div>
        <div><span>巡检状态</span><b class="${isAb ? 'bad' : isWarn ? 'warn' : 'ok'}">${isAb ? '异常 · 待人工确认' : isWarn ? '预警 · 重点关注' : '正常'}</b></div>
        <div><span>关联摄像头</span><b>${isAb ? 'C12-F3-R02' : isWarn ? 'C18-F4-实验区' : 'C08-F3-走廊'}</b></div>
        <div><span>当前状态</span><b>${isAb ? (AI_CASE.tag || '人机复核中') : '例行巡检正常'}</b></div>
        ${isAb ? `<div><span>关联事件</span><b class="bad">${AI_CASE.eventId || '夜间滞留复核'}</b></div>` : ''}
      </div>
      <div class="op-acts">
        <button class="btn btn-primary" data-op-cam>查看监控</button>
        <button class="btn" data-op-detail>详情</button>
      </div>`;
    hydrateIcons(pop);

    let left = 290, top = 210;
    if (anchorEl) {
      const r = anchorEl.getBoundingClientRect(), cr = card.getBoundingClientRect();
      const sx = cr.width / card.offsetWidth || 1;
      const sy = cr.height / card.offsetHeight || 1;
      left = (r.right - cr.left) / sx + 8;
      top = (r.top - cr.top) / sy - 16;
    }
    const pw = pop.offsetWidth || 248, ph = pop.offsetHeight || 180;
    if (left + pw > card.offsetWidth - 12) left = Math.max(12, left - pw - 24);
    if (top + ph > card.offsetHeight - 60) top = Math.max(58, card.offsetHeight - ph - 64);
    if (top < 58) top = 58;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    pop.querySelector('[data-close-pop]').onclick = hidePop;
    pop.querySelector('[data-op-cam]').onclick = () => api.openCamera(isAb ? 'C12-F3-R02' : isWarn ? 'C18-F4-实验区' : 'C08-F3-走廊');
    pop.querySelector('[data-op-detail]').onclick = () => openRoomDetail(room);
  }
  scene.openRoomCard = openRoomCard;

  /* ---------- 10. 底部三维工具栏 + R-01 夜间巡检车载 HUD（与机器人视角完全解耦） ---------- */
  const hudEl = $('#robotHud');
  let activeNightEv = null;
  let lastAcsrRes = null;
  let hudBusy = false;
  let hudOpen = false; // 独立控制 HUD 展开/收起，绝不影响机器人第一视角/追尾跟随状态

  const NIGHT_EVENT_LIST = [
    { key: 'night_ev_1', short: '① F03-R02 实验室深夜逗留', badge: '室内双光', cameraId: 'C12-F3-R02', sourceId: 'campus_lab_tour', profile: 'indoor_rgbd', zoneId: 'F03-R02', simTime: '2026-11-27 23:18:10' },
    { key: 'night_ev_2', short: '② F03 东走廊暗光复核', badge: '走廊 RGB-D', cameraId: 'C08-F3-走廊', sourceId: 'sensor_rgbd_sun_16bit', profile: 'indoor_rgbd', zoneId: 'F03-R02', simTime: '2026-11-27 23:24:00' },
    { key: 'night_ev_3', short: '③ F03 北区科研工位复核', badge: '工位 RGB-D', cameraId: 'C18-F4-实验区', sourceId: 'sensor_rgbd_tum_16bit', profile: 'indoor_rgbd', zoneId: 'F03-R02', simTime: '2026-11-27 23:35:00' }
  ];

  function exitFollowOnly() {
    viewer.setFollowRobot(null);
    $('#sceneTools [data-tool="follow"]')?.classList.remove('active');
    renderRobotHud();
    toast('已退出 R-01 机器人视角（黑夜/HUD 状态保持独立）', 'ok', 1600);
  }

  function renderRobotHud() {
    if (!hudEl) return;
    const robotActive = viewer.state.nightMode || !!viewer.state.followRobot;
    const showAny = hudOpen || robotActive;
    hudEl.hidden = !showAny;
    if (!showAny) return;

    const curEv = activeNightEv || NIGHT_EVENT_LIST[0];
    const modeTxt = viewer.state.followRobot ? (viewer.state.followView === 'fpv' ? '车载第一视角' : '第三人称跟随') : '自由俯瞰';

    // HUD 已关闭/收起，但机器人仍在第一视角/跟随或黑夜巡检中：仅显示不遮挡视野的极简胶囊条
    if (!hudOpen) {
      hudEl.classList.add('is-mini');
      hudEl.innerHTML = `
        <div class="rh-mini-bar">
          <i class="rh-dot"></i>
          <span class="rh-mini-lbl">${modeTxt}</span>
          ${viewer.state.followRobot ? `
            <button class="rh-mini-btn${viewer.state.followView === 'chase' ? ' on' : ''}" id="rhMiniChase" title="切换第三人称跟随">追尾</button>
            <button class="rh-mini-btn${viewer.state.followView === 'fpv' ? ' on' : ''}" id="rhMiniFpv" title="切换车载第一视角">第一视角</button>
            <button class="rh-mini-btn danger" id="rhMiniExit" title="退出机器人跟随视角">退出视角</button>
          ` : ''}
          <button class="rh-mini-btn primary" id="rhExpand" title="展开 R-01 车载多模态 HUD">展开 HUD</button>
        </div>`;
      $('#rhExpand').onclick = () => { hudOpen = true; renderRobotHud(); };
      $('#rhMiniChase')?.addEventListener('click', () => {
        viewer.setFollowRobot('R-01', 'chase');
        renderRobotHud();
      });
      $('#rhMiniFpv')?.addEventListener('click', () => {
        viewer.setFollowRobot('R-01', 'fpv');
        renderRobotHud();
      });
      $('#rhMiniExit')?.addEventListener('click', exitFollowOnly);
      return;
    }

    hudEl.classList.remove('is-mini');
    const hasMatchRes = lastAcsrRes && lastAcsrRes.event_key === curEv.key && lastAcsrRes.overlay_url;
    const imgSrc = hasMatchRes
      ? lastAcsrRes.overlay_url
      : `/api/video/frame/${encodeURIComponent(curEv.cameraId)}?mode=FUSION&source_id=${encodeURIComponent(curEv.sourceId)}&t=${Date.now()}`;
    const detCnt = hasMatchRes ? (lastAcsrRes.detections?.length ?? 0) : '-';
    const latTxt = hasMatchRes && lastAcsrRes.latency_ms ? `${lastAcsrRes.latency_ms}ms` : '室内感知就绪';
    const infMode = (hasMatchRes && lastAcsrRes.inference_mode) || 'indoor_rgbd';

    hudEl.innerHTML = `
      <div class="rh-hd">
        <i class="rh-dot"></i>
        <b>R-01 室内夜间巡检车载 HUD</b>
        <span class="rh-tag">${modeTxt}</span>
        <button class="rh-x" id="rhClose" title="仅隐藏 HUD 面板（不退出当前第一视角/跟随视角）">✕</button>
      </div>
      <div class="rh-ctrl">
        <button class="rh-chip${viewer.state.followRobot && viewer.state.followView === 'chase' ? ' on' : ''}" id="rhChase">第三人称</button>
        <button class="rh-chip${viewer.state.followRobot && viewer.state.followView === 'fpv' ? ' on' : ''}" id="rhFpv">第一视角</button>
        <button class="rh-chip${viewer.state.patrolPaused ? ' on' : ''}" id="rhPause">${viewer.state.patrolPaused ? '继续巡航' : '暂停'}</button>
        ${viewer.state.followRobot ? `<button class="rh-chip danger" id="rhExitView" title="退出机器人跟随，回到全楼俯瞰">退出视角</button>` : ''}
      </div>
      <div class="rh-evlist">
        ${NIGHT_EVENT_LIST.map(ev => `
          <button class="rh-evbtn${curEv.key === ev.key ? ' active' : ''}" data-evk="${ev.key}">
            <span>${ev.short}</span><em>${ev.badge}</em>
          </button>`).join('')}
      </div>
      <div class="rh-cam">
        <img src="${imgSrc}" alt="R-01 室内多模态实时感知画面" />
        <div class="rh-cam-cap">
          <span>${hudBusy ? '室内多模态推理中…' : `${infMode} · 检测 ${detCnt} 目标`}</span>
          <span>${latTxt}</span>
        </div>
      </div>
      <div class="rh-meta">${(hasMatchRes && lastAcsrRes.summary) || curEv.desc || '点击上方室内点位，R-01 将立即抵达对应实验室/走廊并调用室内多模态视觉完成复核。'}</div>
      <div class="rh-acts">
        <button class="btn" id="rhReinfer">${hudBusy ? '推理中…' : '室内多模态复核'}</button>
        <button class="btn btn-primary" id="rhTriggerAgent">触发 Agent 建单</button>
      </div>`;

    // 解耦：关闭 HUD 仅隐藏面板，绝不退出机器人第一视角 / 追尾跟随或黑夜模式
    $('#rhClose').onclick = () => {
      hudOpen = false;
      renderRobotHud();
      toast('HUD 已收起，机器人当前视角保持不变（可随时在右上角重新展开）', 'ok', 1800);
    };
    $('#rhExitView')?.addEventListener('click', exitFollowOnly);
    $('#rhChase').onclick = () => {
      viewer.setFollowRobot('R-01', 'chase');
      $('#sceneTools [data-tool="follow"]')?.classList.add('active');
      $('#sceneTools [data-tool="slice"]')?.classList.add('active');
      renderRobotHud();
    };
    $('#rhFpv').onclick = () => {
      viewer.setFollowRobot('R-01', 'fpv');
      $('#sceneTools [data-tool="follow"]')?.classList.add('active');
      $('#sceneTools [data-tool="slice"]')?.classList.add('active');
      renderRobotHud();
    };
    $('#rhPause').onclick = () => {
      viewer.setPatrolPaused(!viewer.state.patrolPaused);
      renderRobotHud();
    };
    hudEl.querySelectorAll('.rh-evbtn').forEach(btn => {
      btn.onclick = () => viewer.jumpRobotToEvent(btn.dataset.evk);
    });
    $('#rhReinfer').onclick = () => runHudAcsr(curEv);
    $('#rhTriggerAgent').onclick = async () => {
      if (!runtimeCfg.connected) {
        toast('离线模式：请启动后端服务后触发真实 Agent 建单', 'warn', 2400);
        return;
      }
      toast(`正在上报 ${curEv.title || curEv.short} 至多模态 Agent…`, 'info', 2200);
      try {
        const res = await triggerAgentInspect({
          cameraId: curEv.cameraId,
          simTime: curEv.simTime,
          inferenceMode: curEv.profile === 'indoor_rgbd' ? 'acsr_indoor' : 'acsr_outdoor',
          prompt: `夜间三维巡检小车 R-01 在 ${curEv.title || curEv.short} 发现异常逗留目标，请调用真实 ACSR 权重检测并按 R01-R07 规则完成建单与派工。`
        });
        toast(res.event_id ? `夜间异常已建单：${res.event_id}` : (res.reply || 'Agent 研判完成'), 'ok', 3200);
        import('./app.js').then(m => m.syncFromBackend?.(true));
      } catch (e) {
        toast(`Agent 调度失败：${e.message}`, 'err', 3000);
      }
    };
  }

  async function runHudAcsr(ev) {
    if (hudBusy) return;
    hudBusy = true;
    renderRobotHud();
    try {
      if (runtimeCfg.connected) {
        const resp = await runRobotViewAcsr({
          eventKey: ev.key,
          cameraId: ev.cameraId,
          sourceId: ev.sourceId,
          profile: ev.profile,
          zoneId: ev.zoneId || 'F03-R02'
        });
        if (resp?.code === 0 && resp.data) {
          lastAcsrRes = resp.data;
        }
      }
    } catch (_) {
      // 后端不可达时保持现有快照预览
    } finally {
      hudBusy = false;
      renderRobotHud();
    }
  }

  function handleNightEncounter(ev) {
    activeNightEv = ev;
    toast(`⚠ R-01 夜间巡检遭遇：${ev.title}`, 'warn', 2800);
    runHudAcsr(ev);
  }

  scene.toggleNightMode = (force) => {
    if (state.view !== 'model') setView('model');
    const on = force !== undefined ? !!force : !viewer.state.nightMode;
    viewer.setNightMode(on);
    card.classList.toggle('night-scene', on);
    $('#sceneTools [data-tool="night"]')?.classList.toggle('active', on);
    if (on) hudOpen = true;
    renderRobotHud();
    toast(on ? '已切换黑夜巡检场景：R-01 探照灯已开启，3 处夜间逗留事件已布防' : '已恢复日间/傍晚标准光照', 'ok', 2200);
    if (on && !lastAcsrRes) runHudAcsr(NIGHT_EVENT_LIST[0]);
  };

  scene.toggleFollowRobot = (mode) => {
    if (state.view !== 'model') setView('model');
    if (viewer.state.followRobot && !mode) {
      exitFollowOnly();
      return;
    }
    const targetView = mode || 'chase';
    if (!viewer.state.nightMode) {
      viewer.setNightMode(true);
      card.classList.add('night-scene');
      $('#sceneTools [data-tool="night"]')?.classList.add('active');
    }
    viewer.setFollowRobot('R-01', targetView);
    api.selectFloor('F3', true);
    state.tools.slice = true;
    $('#sceneTools [data-tool="slice"]')?.classList.add('active');
    $('#sceneTools [data-tool="follow"]')?.classList.add('active');
    hudOpen = true;
    toast('已进入 R-01 三维小车跟随巡检视角（关闭 HUD 不会退出当前视角）', 'ok', 2400);
    if (!lastAcsrRes) runHudAcsr(NIGHT_EVENT_LIST[0]);
    renderRobotHud();
  };

  scene.toggleRobotHud = (force) => {
    hudOpen = force !== undefined ? !!force : !hudOpen;
    renderRobotHud();
  };

  $('#sceneTools').addEventListener('click', e => {
    const b = e.target.closest('.st-btn'); if (!b) return;
    const tool = b.dataset.tool;
    switch (tool) {
      case 'night': scene.toggleNightMode(); break;
      case 'follow': scene.toggleFollowRobot(); break;
      case 'explode': {
        if (state.view !== 'model') setView('model');
        if (viewer.state.followRobot) viewer.setFollowRobot(null);
        $('#sceneTools [data-tool="follow"]')?.classList.remove('active');
        const on = !b.classList.contains('active');
        b.classList.toggle('active', on);
        state.tools.explode = on;
        viewer.setExplode(on);
        toast(`三维楼层已${on ? '平滑展开' : '合并复位'}`, 'ok', 1600);
        break;
      }
      case 'slice': {
        if (state.view !== 'model') setView('model');
        const on = !b.classList.contains('active');
        b.classList.toggle('active', on);
        state.tools.slice = on;
        viewer.setSlice(on);
        toast(on ? `已透视聚焦 ${state.floor} 层（上层半透明抬升）` : '已恢复全楼外观', 'ok', 1800);
        break;
      }
      case 'locate': openLocate(); break;
      case 'route':
      case 'cameras':
      case 'robots':
      case 'guards':
        toggleTool(b, tool);
        break;
      case 'fusion': openFusion(); break;
    }
  });

  function toggleTool(btn, key) {
    const on = !btn.classList.contains('active');
    btn.classList.toggle('active', on);
    state.tools[key] = on;
    viewer.setLayers({ [key]: on });
    const names = { route: '三维巡检路线', cameras: '三维摄像头点位', robots: '三维机器人', guards: '三维巡检人员' };
    toast(`${names[key]}已${on ? '显示' : '隐藏'}`, 'ok', 1400);
  }
  scene.toggleTool = toggleTool;

  function openLocate() {
    const m = modal({
      title: '房间三维定位', iconName: 'target', width: 540,
      body: `<div class="form-row"><label>选择楼层</label>
          <div class="radio-row" id="lcFloors">${BUILDING.floors.map(f =>
            `<div class="opt${f.id === (FLOORS.find(x => x.id === state.floor) || {}).src ? ' on' : ''}" data-f="${f.id}">${f.id}</div>`).join('')}</div></div>
        <div class="form-row"><label>输入房间编号（如 F03-R02、F04-R01）</label>
          <input type="text" id="lcInput" placeholder="F03-R02" value="F03-R02"></div>
        <div class="form-err" id="lcErr"></div>
        <div class="info-box" style="font-size:12px">提示：定位将自动切换至目标楼层并启用三维剖切透视，直接拉近镜头至对应房间节点。</div>`,
      footer: `<button class="btn" data-close-btn>取消</button>
        <button class="btn btn-primary" id="lcOk"><span class="ic" data-icon="target"></span>三维定位</button>`
    });
    m.el.querySelectorAll('#lcFloors .opt').forEach(o => o.onclick = () => {
      m.el.querySelectorAll('#lcFloors .opt').forEach(x => x.classList.remove('on'));
      o.classList.add('on');
      m.el.querySelector('#lcInput').value = `${o.dataset.f}-R01`;
    });
    m.el.querySelector('#lcOk').onclick = () => {
      const id = m.el.querySelector('#lcInput').value.trim().toUpperCase();
      const r = scene.roomOf(id);
      if (!r || r.name === '房间') {
        const err = m.el.querySelector('#lcErr');
        err.textContent = '未找到该房间编号，请检查格式（示例：F03-R02）';
        err.classList.add('show');
        return;
      }
      m.close();
      api.selectFloor(r.floor);
      if (state.view === 'model') {
        state.tools.slice = true;
        $('#sceneTools [data-tool="slice"]')?.classList.add('active');
        viewer.focusRoom(r.id);
        setTimeout(() => openRoomCard(r, null), 260);
      } else {
        setView('plan');
      }
      toast(`已三维定位至 ${r.id} ${r.name}`, 'ok', 1800);
    };
  }

  function openFusion() {
    const roomLbl = AI_CASE.roomId || 'F03-R02';
    const camLbl = AI_CASE.cameraId || 'C12-F3-R02';
    const rgbSrc = (AI_CASE.rgb_url ? `${AI_CASE.rgb_url}&t=${Date.now()}` : null) || `/api/video/frame/${encodeURIComponent(camLbl)}?mode=RGB&t=${Date.now()}`;
    const irSrc = (AI_CASE.ir_url ? `${AI_CASE.ir_url}&t=${Date.now()}` : null) || `/api/video/frame/${encodeURIComponent(camLbl)}?mode=IR&t=${Date.now()}`;
    const rulesLbl = (AI_CASE.rule_ids && AI_CASE.rule_ids.length) ? AI_CASE.rule_ids.join(' / ') : 'R01 / R02 / R06';
    const m = modal({
      title: `多模态融合分析 · ${roomLbl}`, iconName: 'merge', width: 820,
      body: `<div style="display:grid;grid-template-columns:minmax(260px,1fr) 1fr;gap:14px">
        <div>
          <img src="${rgbSrc}" onerror="this.src='assets/img/cam3_photo.png'" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:5px;border:1px solid var(--c-border)">
          <div class="info-box" style="margin-top:8px;font-size:12px">RGB 可见光（${camLbl}）：室内实验室工位实时实景画面</div>
          <img src="${irSrc}" onerror="this.src='assets/img/thermal.png'" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:5px;margin-top:10px;border:1px solid rgba(239,105,120,.45)">
          <div class="info-box" style="margin-top:8px;font-size:12px">红外 / 深度辅助模态：与 RGB 视角严格空间对齐，通过 R01 门控</div>
        </div>
        <div>
          <div class="sec-t">多模态融合权重</div>
          ${[['RGB 可见光感知', 50, '#6cb8f0'], ['红外 / 深度辅助模态', 35, '#e9b75b'], ['时空规则门控 (R01–R07)', 15, '#48c78e']].map(([n, v, c]) => `
            <div style="margin-bottom:10px">
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--c-text-2)"><span>${n}</span><b class="num">${v}%</b></div>
              <div class="bar" style="margin-top:5px"><i style="width:${v}%;background:${c}"></i></div>
            </div>`).join('')}
          <div class="sec-t">判定链路</div>
          <div class="steps">
            <div class="step done"><b>采集双光帧 (${camLbl})</b><em>RGB + 辅助模态配对完整（R01 通过）</em></div>
            <div class="step done"><b>多模态检测 (ACSR)</b><em>室内人员滞留目标高置信检出</em></div>
            <div class="step done"><b>规则判定 (${rulesLbl})</b><em>限制区域 + 夜间时段命中，已建单 ${AI_CASE.eventId || ''}</em></div>
            <div class="step now"><b>人机协同结论</b><em>${AI_CASE.summary || '已调度巡检机器人近景补证并等待授权保安现场核实。'}</em></div>
          </div>
          <div class="info-box" style="font-size:12px;margin-top:10px">融合结果仅用于风险排序与人机协同派单，最终结案须授权保安填写现场核实意见（R07）。</div>
        </div>
      </div>`,
      footer: `<button class="btn" data-close-btn>关闭</button>
        <button class="btn btn-primary" id="fusGo">查看事件详情</button>`
    });
    m.el.querySelector('#fusGo').onclick = () => { m.close(); import('./app.js').then(a => a.openAiDetailPublic?.()); };
  }

  function openRoomDetail(room) {
    const isAb = room.id === 'F03-R02';
    const meta = FLOOR_META[room.floor] || {};
    drawer({
      title: `${room.id} ${room.name}`, sub: `${room.floor || 'F3'} · ${meta.zone || '教学空间'}`, iconName: 'plan',
      body: `<div class="status-flow" style="margin-bottom:14px">
          <span class="sf done">巡检完成</span><span class="arw">›</span>
          <span class="sf ${isAb ? 'now' : 'done'}">${isAb ? (AI_CASE.tag || '异常待确认') : '正常'}</span>
        </div>
        <dl class="kv">
          <dt>房间编号</dt><dd class="mono">${room.id}</dd>
          <dt>空间类型</dt><dd>${({ LAB: '实验室', OFFICE: '办公室', MEETING: '研讨室', COMMON: '公共空间', CLASSROOM: '智慧教室', HALL: '大厅' })[room.type] || '房间'}</dd>
          <dt>楼层中心</dt><dd>${meta.centers || '—'}</dd>
          <dt>关联摄像头</dt><dd>${isAb ? 'C12-F3-R02（可见光 + 红外/深度）' : 'C08-F3-走廊'}</dd>
          <dt>三维节点</dt><dd class="mono">ROOM_${room.id.replace('-', '_')}</dd>
          <dt>布局口径</dt><dd>教学楼功能示意分区</dd>
        </dl>
        ${isAb ? `<div class="sec-t" style="margin-top:16px">实时异常研判</div>
          <div class="info-box" style="border-color:rgba(239,105,120,.45)">${AI_CASE.summary || '夜间限制时段检测到室内工位人员滞留，已触发机器人近景补证与授权保安复核流程。'}${AI_CASE.eventId ? `（${AI_CASE.eventId}）` : ''}</div>` : ''}`,
      footer: `<button class="btn" data-close-btn>关闭</button>
        <button class="btn" id="rdCam"><span class="ic" data-icon="cctv"></span>查看监控</button>
        <button class="btn btn-primary" id="rdOrder"><span class="ic" data-icon="user-add"></span>派发工单</button>`
    });
    $('#rdCam').onclick = () => api.openCamera(isAb ? 'C12-F3-R02' : 'C08-F3-走廊');
    $('#rdOrder').onclick = () => import('./app.js').then(m => m.dispatchDialog(room.id));
  }

  hydrateIcons(card);
}
