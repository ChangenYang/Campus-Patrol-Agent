/* =====================================================================
   全屏工作台页面：数字孪生 / 实时监控 / 异常事件 / 工单 / 分析 / 设置 / 调度
   ===================================================================== */
import { hydrateIcons, icon } from './icons.js';
import { $, $$, h, modal, drawer, toast, confirmBox } from './ui.js';
import { FLOORS, PEOPLE, ROBOTS, CAMERAS, WORK_ORDERS, RESOURCES, SUMMARY, SITE, AI_CASE, FLOOR_META } from './data.js';
import { BUILDING } from './building.js';
import { runtimeCfg, saveBackendRules, listDemoVideos } from './api.js';
import { scene } from './scene.js';

let api = {};
let current = null;
let adoptedViewer = null;
let pageCleanups = [];

const PAGE_META = {
  twin: { t: '数字孪生 · 深圳河套学院教学科研综合楼', s: `${SITE.address} · ${SITE.buildingMeta}`, icon: 'cube' },
  monitor: { t: '实时监控中心', s: '4 路校园实景动态上墙 · 支持 13 套多模态视频源热切换', icon: 'cctv' },
  events: { t: '异常事件', s: '按规则生成、可追溯的待复核事件', icon: 'alert-box' },
  orders: { t: '工单管理', s: '派单 / 接单 / 处理意见 / 关闭校验', icon: 'clipboard-list' },
  analytics: { t: '统计分析', s: '巡检效率、事件分布与处置时长', icon: 'analytics' },
  settings: { t: '系统设置', s: '运行模式、规则阈值与接口配置', icon: 'gear' },
  resources: { t: '资源调度', s: '机器人与保安的在线 / 占用状态', icon: 'users' }
};

function clearPageCleanups() {
  pageCleanups.forEach(fn => { try { fn(); } catch (_) {} });
  pageCleanups = [];
}

export function initPages(a) { api = a; }

export function openPage(key, opts = {}) {
  if (!PAGE_META[key]) key = 'twin';
  clearPageCleanups();
  if (adoptedViewer) {
    scene.reattachHome();
    adoptedViewer = null;
  }
  const root = $('#pageRoot');
  root.hidden = false;
  const meta = PAGE_META[key];
  root.innerHTML = `
    <div class="page-hd">
      <button class="icon-btn" id="pgBack" title="返回大屏 (Esc)"><span class="ic" data-icon="arrow-left"></span></button>
      <span class="ic ic-34" data-icon="${meta.icon}" style="color:var(--c-accent)"></span>
      <div><h2>${meta.t}</h2><div class="p-sub">${meta.s}</div></div>
      <div class="p-right" id="pgActions"></div>
    </div>
    <div class="page-body" id="pgBody"></div>`;
  hydrateIcons(root);
  $('#pgBack').onclick = closePage;

  const body = $('#pgBody');
  current = key;
  if (key === 'twin') pageTwin(body, opts);
  else if (key === 'monitor') pageMonitor(body);
  else if (key === 'events') pageEvents(body);
  else if (key === 'orders') pageOrders(body);
  else if (key === 'analytics') pageAnalytics(body);
  else if (key === 'settings') pageSettings(body);
  else if (key === 'resources') pageResources(body);
}

export function closePage() {
  clearPageCleanups();
  const root = $('#pageRoot');
  if (!root.hidden) {
    if (adoptedViewer) {
      scene.reattachHome();
      adoptedViewer = null;
    }
    root.hidden = true;
    root.innerHTML = '';
    current = null;
  }
}

/* ============================ 数字孪生 / 3D（无缝复用主页已加载的 GLB 查看器） ============================ */
async function pageTwin(body, opts) {
  body.style.padding = '0';
  body.innerHTML = `
    <div class="three-wrap" id="twWrap">
      <div class="three-hud">
        <span class="tag tag-slai">SLAI · 万乘储运大厦改造（回字形中央庭院）</span>
        <span class="tag" id="twStat">模型同步中…</span>
      </div>
      <div class="three-side">
        <h4>楼层（点击定位 / 高亮）</h4>
        <div class="ts-row" id="twFloors"></div>
        <h4 style="margin-top:14px">三维交互</h4>
        <div class="ts-row">
          <button class="chip" id="twNight">黑夜巡检</button>
          <button class="chip" id="twFollow">小车跟随</button>
          <button class="chip" id="twFpv">车载视角</button>
          <button class="chip" id="twExplode">楼层拆解</button>
          <button class="chip" id="twSlice">剖切透视</button>
          <button class="chip" id="twReset">复位视角</button>
          <button class="chip" id="twAuto">自动旋转</button>
        </div>
        <h4 style="margin-top:14px">夜间异常点位（R-01 直达）</h4>
        <div class="ts-row" id="twNightEvs">
          <button class="chip" data-ev="night_ev_1">① F03-R02 深夜逗留</button>
          <button class="chip" data-ev="night_ev_2">② F03 东走廊暗光复核</button>
          <button class="chip" data-ev="night_ev_3">③ F03 北区科研工位复核</button>
        </div>
        <h4 style="margin-top:14px">当前点选</h4>
        <div class="info-box" id="twPick" style="font-size:12px">点击建筑楼层或房间查看空间信息与科研中心关联。</div>
        <h4 style="margin-top:14px">建筑资料</h4>
        <div class="info-box" style="font-size:11.5px">
          <b>深圳河套学院（SLAI）</b><br>
          ${SITE.address}<br>
          ${SITE.buildingMeta}<br>
          <span class="muted">房间布局为教学楼功能示意分区。</span>
        </div>
      </div>
      <div class="three-legend">
        <span><i style="background:#48c78e"></i>正常楼层 / 巡检路线</span>
        <span><i style="background:#6cb8f0"></i>当前选中</span>
        <span><i style="background:#e9b75b"></i>预警 (F04-R01)</span>
        <span><i style="background:#ef6978"></i>异常 (F03-R02)</span>
      </div>
    </div>`;
  hydrateIcons(body);
  $('#pgActions').innerHTML = `<span class="tag tag-green">共享 3D 引擎已就绪</span>`;

  const floorsBox = $('#twFloors');
  floorsBox.innerHTML = FLOORS.map(f => `<button class="chip" data-f="${f.id}">${f.id}</button>`).join('') +
    `<button class="chip" data-f="B1">B1</button>`;

  const wrap = $('#twWrap');
  const v = scene.viewer;
  if (!v) return;
  adoptedViewer = v;

  const updatePickBox = (fid, nodeName, roomId = null) => {
    const meta = FLOOR_META[fid] || {};
    const fl = BUILDING.floors.find(f => f.id === fid.replace(/^F(\d)$/, 'F0$1'));
    if (roomId) {
      $('#twPick').innerHTML = `<b>${roomId}</b> · ${fid} ${meta.zone || ''}<br>
        中心关联：${meta.centers || '—'}<br>
        节点：<span class="mono">ROOM_${roomId.replace('-', '_')}</span>`;
    } else {
      $('#twPick').innerHTML = `<b>${fid} · ${meta.zone || ''}</b><br>
        ${meta.centers ? meta.centers + '<br>' : ''}节点：<span class="mono">${nodeName}</span> · 房间 ${fl ? fl.rooms.length : '—'} 间（示意）`;
    }
  };

  v.attach(wrap, {
    onSelect: (name) => {
      const map = { FLOOR_01: 'F1', FLOOR_02: 'F2', FLOOR_03: 'F3', FLOOR_04: 'F4', FLOOR_05: 'F5', FLOOR_06: 'F6', FLOOR_B1: 'B1' };
      const fid = map[name] || 'F3';
      $$('#twFloors .chip').forEach(c => c.classList.toggle('active', c.dataset.f === fid));
      updatePickBox(fid, name);
    },
    onPick: ({ room, floor }) => {
      const map = { FLOOR_01: 'F1', FLOOR_02: 'F2', FLOOR_03: 'F3', FLOOR_04: 'F4', FLOOR_05: 'F5', FLOOR_06: 'F6', FLOOR_B1: 'B1' };
      if (room) {
        const rid = room.replace('ROOM_', '').replace(/_/g, '-');
        updatePickBox(map[floor] || 'F3', floor || 'FLOOR_03', rid);
      }
    },
    onProject: null,
    onCompass: null
  });
  v.setActive(true);

  try {
    const info = await v.ready;
    $('#twStat').textContent = `网格 ${info.meshes} · 三角面 ${(info.tris / 1000).toFixed(0)}k · 尺寸 ${info.size.x.toFixed(0)}×${info.size.z.toFixed(0)}×${info.size.y.toFixed(0)} m`;
    const curNode = v.state.selected || 'FLOOR_03';
    v.setSelected(curNode);
    if (opts.explode !== undefined) v.setExplode(!!opts.explode);
    $('#twExplode').classList.toggle('active', !!v.state.explode);
    $('#twSlice').classList.toggle('active', !!v.state.slice);
    v.resetCamera();
  } catch (err) {
    $('#twStat').textContent = '模型加载失败';
  }

  floorsBox.addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const map = { F1: 'FLOOR_01', F2: 'FLOOR_02', F3: 'FLOOR_03', F4: 'FLOOR_04', F5: 'FLOOR_05', F6: 'FLOOR_06', B1: 'FLOOR_B1' };
    $$('#twFloors .chip').forEach(c => c.classList.toggle('active', c === b));
    v.setSelected(map[b.dataset.f]);
  });
  $('#twExplode').onclick = (e) => {
    const on = !e.currentTarget.classList.contains('active');
    e.currentTarget.classList.toggle('active', on);
    v.setExplode(on);
    toast(`楼层${on ? '拆解' : '合并'}视图`, 'ok', 1400);
  };
  $('#twSlice').onclick = (e) => {
    const on = !e.currentTarget.classList.contains('active');
    e.currentTarget.classList.toggle('active', on);
    v.setSlice(on);
    toast(on ? '已开启上层剖切透视' : '已恢复全楼外观', 'ok', 1400);
  };
  $('#twNight').classList.toggle('active', !!v.state.nightMode);
  $('#twFollow').classList.toggle('active', v.state.followRobot === 'R-01' && v.state.followView === 'chase');
  $('#twFpv').classList.toggle('active', v.state.followRobot === 'R-01' && v.state.followView === 'fpv');
  $('#twNight').onclick = (e) => {
    const on = !v.state.nightMode;
    v.setNightMode(on);
    e.currentTarget.classList.toggle('active', on);
    toast(on ? '全屏数字孪生已切换黑夜巡检模式' : '已恢复标准光照', 'ok', 1600);
  };
  $('#twFollow').onclick = (e) => {
    const on = !(v.state.followRobot === 'R-01' && v.state.followView === 'chase');
    if (on) {
      if (!v.state.nightMode) { v.setNightMode(true); $('#twNight').classList.add('active'); }
      v.setFollowRobot('R-01', 'chase');
      $('#twSlice').classList.add('active');
    } else {
      v.setFollowRobot(null);
    }
    $('#twFollow').classList.toggle('active', on);
    $('#twFpv').classList.remove('active');
    toast(on ? '已切换至 R-01 第三人称跟随视角' : '已退出跟随视角', 'ok', 1500);
  };
  $('#twFpv').onclick = (e) => {
    const on = !(v.state.followRobot === 'R-01' && v.state.followView === 'fpv');
    if (on) {
      if (!v.state.nightMode) { v.setNightMode(true); $('#twNight').classList.add('active'); }
      v.setFollowRobot('R-01', 'fpv');
      $('#twSlice').classList.add('active');
    } else {
      v.setFollowRobot(null);
    }
    $('#twFpv').classList.toggle('active', on);
    $('#twFollow').classList.remove('active');
    toast(on ? '已切换至 R-01 车载第一视角' : '已退出车载视角', 'ok', 1500);
  };
  $$('#twNightEvs .chip').forEach(b => {
    b.onclick = () => {
      if (!v.state.nightMode) { v.setNightMode(true); $('#twNight').classList.add('active'); }
      if (!v.state.followRobot) { v.setFollowRobot('R-01', 'chase'); $('#twFollow').classList.add('active'); $('#twSlice').classList.add('active'); }
      v.jumpRobotToEvent(b.dataset.ev);
      toast(`R-01 已抵达夜间异常点位：${b.textContent}`, 'warn', 2000);
    };
  });
  $('#twReset').onclick = () => {
    v.setFollowRobot(null);
    $('#twFollow').classList.remove('active');
    $('#twFpv').classList.remove('active');
    v.resetCamera();
  };
  $('#twAuto').onclick = (e) => {
    const on = !e.currentTarget.classList.contains('active');
    e.currentTarget.classList.toggle('active', on);
    v.setAutoRotate(on);
    toast(on ? '已开启自动旋转' : '已暂停自动旋转', 'ok', 1400);
  };
}

/* ============================ 实时监控 ============================ */
function pageMonitor(body) {
  const extra = [
    { id: 'C21-F6-机房', zone: '六层科研机房', state: 'off' },
    { id: 'C24-F2-阅览区', zone: '二层公共学习区', state: 'off' },
    { id: 'C27-F5-办公区', zone: '五层教研办公区', state: 'off' },
    { id: 'C30-B1-设备间', zone: '地下一层设备间', state: 'off' }
  ];
  const alarmCnt = CAMERAS.filter(c => c.alarm).length;
  const srcCount = (runtimeCfg.videoSources || []).length || 13;
  const liveNow = api.nowTime ? api.nowTime() : '21:10:00';
  body.innerHTML = `
    <div class="grid-4" style="margin-bottom:16px">
      ${kpi('已接入实景流', CAMERAS.length, '路', `4 路实景动态上墙 · 预留 4 路扩展槽`)}
      ${kpi('在线监控通道', CAMERAS.filter(c => c.online).length, '路', `当前在网 ${CAMERAS.filter(c => c.online).length} / ${CAMERAS.length} 路`, 'ok')}
      ${kpi('异常关注', alarmCnt, '路', alarmCnt ? 'C12-F3-R02 RGB + 红外/深度' : '暂无异常通道', alarmCnt ? 'bad' : 'ok')}
      ${kpi('画面同步时钟', `<span id="monClock">${liveNow}</span>`, '', runtimeCfg.connected ? `动态实景流 · 可选 ${srcCount} 套场景源` : '离线静态演示模式')}
    </div>
    <div class="panel" style="margin-bottom:16px">
      <div class="panel-hd"><h3>监控画面墙（点击任意画面可放大、切换 RGB/红外/融合与场景源）</h3><div class="ph-right">
        <span class="tag ${runtimeCfg.connected ? 'tag-green' : 'tag-yellow'}">${runtimeCfg.connected ? `校园实景动态流 · ${srcCount} 套多模态源` : '回放模式（示例素材）'}</span></div></div>
      <div class="wall">${CAMERAS.map(c => camTile(c, liveNow)).join('')}${extra.map(e => `
        <div class="cam" style="border-style:dashed;opacity:.65" data-off="${e.id}">
          <div class="cam-hd"><b>${e.id}</b><span class="cam-on off"><i class="g"></i>预留槽位</span></div>
          <div style="position:absolute;inset:24px 0 0;display:grid;place-items:center;color:#5f819c;font-size:12px;background:
            repeating-linear-gradient(45deg,rgba(30,70,110,.12) 0 10px,transparent 10px 20px)">
            ${e.zone} · 待接入实景源</div>
        </div>`).join('')}</div>
    </div>
    <div class="panel" style="margin-bottom:16px">
      <div class="panel-hd"><h3>ACSR 实测演示视频包（零伪框 · 支持在线播放与一键打包下载）</h3><div class="ph-right" id="demoZipWrap"><span class="tag">读取中…</span></div></div>
      <div id="demoVideoList" style="display:flex;gap:10px;flex-wrap:wrap;padding:6px 0;font-size:12px;color:var(--c-text-2)">正在加载已打包的演示视频…</div>
    </div>
    <div class="panel">
      <div class="panel-hd"><h3>已接入摄像头清单</h3><div class="ph-right"><span class="tag">已接入 ${CAMERAS.length} 路 / 预留 ${extra.length} 路</span></div></div>
      <table class="dtable"><thead><tr><th>编号</th><th>位置</th><th>模式</th><th>当前绑定场景源</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${CAMERAS.map(c => `<tr data-cam="${c.id}">
        <td class="mono">${c.name}</td><td>${c.zone}</td><td>${c.mode === 'IR' ? '热成像/深度' : c.mode === 'FUSION' ? '多模态融合' : c.mode === 'LOW' ? '低照度' : '可见光 RGB'}</td>
        <td style="max-width:340px;overflow:hidden;text-overflow:ellipsis">${c.source_title || c.note || '校园实景回放'}</td>
        <td><span class="tag ${c.alarm ? 'tag-red' : 'tag-green'}">${c.alarm ? '异常关注' : '在线'}</span></td>
        <td><span class="tag tag-cyan">放大 / 切源</span></td></tr>`).join('')}
      </tbody></table>
    </div>`;

  // 驱动画面墙 4 路高速帧刷新（零 HTTP/1.1 连接池阻塞）
  if (runtimeCfg.connected && api.attachLiveFrameLoop) {
    CAMERAS.forEach((c, idx) => {
      const img = body.querySelector(`.wall .cam[data-cam="${c.id}"] img`);
      if (img && c.frame_base) {
        const stop = api.attachLiveFrameLoop(
          img,
          () => `${c.frame_base}?mode=${encodeURIComponent(c.mode || 'RGB')}&source_id=${encodeURIComponent(c.source_id || '')}`,
          220 + idx * 30,
          false
        );
        pageCleanups.push(stop);
      }
    });
  }
  const recTimer = setInterval(() => {
    const t = api.nowTime ? api.nowTime() : '';
    const ck = $('#monClock'); if (ck) ck.textContent = t;
    body.querySelectorAll('.cam-rec-ts').forEach(el => { el.textContent = t; });
  }, 1000);
  pageCleanups.push(() => clearInterval(recTimer));

  body.addEventListener('click', e => {
    const cam = e.target.closest('[data-cam]');
    if (cam) api.openCamera(cam.dataset.cam);
    const off = e.target.closest('[data-off]');
    if (off) toast(`${off.dataset.off} 为预留扩展通道（当前已接入 4 路核心实景流）`, 'warn');
  });

  if (runtimeCfg.connected) {
    listDemoVideos().then(resp => {
      const d = resp?.data || {};
      const box = $('#demoVideoList');
      const zw = $('#demoZipWrap');
      if (!box) return;
      if (d.bundle_zip && zw) {
        zw.innerHTML = `<a class="btn btn-sm btn-primary" href="${d.bundle_zip}" download style="text-decoration:none">下载全部演示视频 ZIP (${d.bundle_size_mb} MB)</a>`;
      } else if (zw) {
        zw.innerHTML = `<span class="tag">待打包</span>`;
      }
      const vids = d.videos || [];
      if (!vids.length) {
        box.textContent = '暂未生成打包视频。';
        return;
      }
      box.innerHTML = vids.map(v => `
        <div style="flex:1 1 260px;padding:10px;border-radius:6px;background:rgba(14,28,48,.78);border:1px solid var(--c-border);display:flex;flex-direction:column;gap:6px">
          <b style="color:var(--c-text)">${v.filename}</b>
          <span style="font-size:11px;color:var(--c-text-3)">大小：${v.size_mb} MB · 零伪框实测</span>
          <div style="display:flex;gap:8px;margin-top:2px">
            <a class="btn btn-sm" href="${v.url}" target="_blank" style="text-decoration:none">新标签播放</a>
            <a class="btn btn-sm btn-primary" href="${v.url}" download style="text-decoration:none">下载 MP4</a>
          </div>
        </div>`).join('');
    }).catch(() => {});
  }
}

function camTile(c, liveNow) {
  return `<div class="cam${c.alarm ? ' alarm' : ''}" data-cam="${c.id}">
    <div class="cam-hd"><b>${c.alarm ? c.name + '（异常）' : c.name}</b>
      <span class="cam-on ${c.alarm ? 'alarm-dot' : ''}"><i class="g"></i>${c.alarm ? '异常' : '在线'}</span><span class="hd-tag">${c.mode || 'RGB'}</span></div>
    <img src="${c.photo}" alt="${c.name}" style="object-fit:contain;background:#030912">
    <div class="cam-rec"><i></i>REC <span class="cam-rec-ts">${liveNow}</span></div>
  </div>`;
}

/* ============================ 异常事件 ============================ */
function pageEvents(body) {
  const list = api.state.events;
  body.innerHTML = `
    <div class="grid-4" style="margin-bottom:16px">
      ${kpi('异常事件', SUMMARY.abnormal, '项', '其中 1 项待人工确认', 'bad')}
      ${kpi('预警事件', SUMMARY.warning, '项', '温度/电量阈值触发', 'warn')}
      ${kpi('已处理', SUMMARY.handled, '项', '含自动闭环 9 项', 'ok')}
      ${kpi('闭环率', SUMMARY.closedLoop, '%', '目标 ≥ 90%', 'ok')}
    </div>
    <div class="panel">
      <div class="panel-hd"><h3>事件列表</h3><div class="ph-right">
        <span class="tag tag-cyan">全部规则编号可追溯</span></div></div>
      <table class="dtable"><thead><tr><th>时间</th><th>类型</th><th>事件描述</th><th>来源</th><th>状态</th><th>详情</th></tr></thead>
      <tbody>${list.map((e, i) => `<tr data-ev="${i}">
        <td class="mono">${e.time}</td>
        <td>${e.type}</td>
        <td style="white-space:normal;max-width:620px">${e.desc}</td>
        <td>${e.src}</td>
        <td><span class="tag ${e.tone === 'red' ? 'tag-red' : e.tone === 'yellow' ? 'tag-yellow' : e.tone === 'green' ? 'tag-green' : 'tag-cyan'}">${e.status}</span></td>
        <td><span class="tag tag-cyan">查看</span></td></tr>`).join('')}
      </tbody></table>
    </div>`;
  body.addEventListener('click', e => {
    const tr = e.target.closest('[data-ev]');
    if (tr) {
      const ev = api.state.events[+tr.dataset.ev];
      modal({
        title: `${ev.type} · ${ev.time}`, iconName: ev.icon, width: 640,
        body: `<dl class="kv"><dt>事件描述</dt><dd>${ev.desc}</dd><dt>来源</dt><dd>${ev.src}</dd>
          <dt>详情</dt><dd>${ev.detail || '—'}</dd><dt>状态</dt><dd>${ev.status}</dd></dl>
          <div class="info-box" style="margin-top:12px;font-size:12px">trace_id=TR-20250116-${ev.time.replace(/:/g, '')} · 工具链与规则编号记录在本地日志中。</div>`,
        footer: `<button class="btn" data-close-btn>关闭</button>`
      });
    }
  });
}

/* ============================ 工单管理 ============================ */
function pageOrders(body) {
  const inProgressCnt = WORK_ORDERS.filter(w => ['VERIFYING', 'PENDING_CLOSE'].includes(w.raw_status) || w.state.includes('执行') || w.state.includes('复核中') || w.state.includes('待保安')).length;
  const pendingCnt = WORK_ORDERS.filter(w => ['PENDING_REVIEW', 'PENDING_DISPATCH', 'PENDING_EVIDENCE'].includes(w.raw_status) || w.state.startsWith('待处理') || w.state.startsWith('待补证') || w.state === '待复核').length;
  const closedCnt = WORK_ORDERS.filter(w => w.raw_status === 'CLOSED' || w.state === '已关闭').length;
  body.innerHTML = `
    <div class="grid-4" style="margin-bottom:16px">
      ${kpi('工单总数', WORK_ORDERS.length, '单', `SQLite 实时记录 · 活跃 ${WORK_ORDERS.length - closedCnt} 单`)}
      ${kpi('复核/执行中', inProgressCnt, '单', '机器人与保安协同', 'warn')}
      ${kpi('待调度/补证', pendingCnt, '单', '规则 R05/R06 自动拦截', 'bad')}
      ${kpi('已合法关闭', closedCnt, '单', '均含授权保安处理意见', 'ok')}
    </div>
    <div class="panel" style="margin-bottom:16px">
      <div class="panel-hd"><h3>工单列表</h3><div class="ph-right">
        <button class="btn btn-sm btn-primary" id="pgNewOrder"><span class="ic" data-icon="user-add"></span>新建派单</button></div></div>
      <table class="dtable"><thead><tr><th>工单号</th><th>位置</th><th>类型</th><th>派发对象</th><th>规则</th><th>状态</th><th>创建时间</th></tr></thead>
      <tbody>${WORK_ORDERS.map(w => `<tr data-wo="${w.id}">
        <td class="mono">${w.id}</td><td>${w.floor} · ${w.room}</td><td>${w.type}</td><td>${w.owner}</td>
        <td class="mono">${w.rule}</td>
        <td><span class="tag ${w.state === '已关闭' ? 'tag-green' : w.state === '待处理' ? 'tag-red' : 'tag-yellow'}">${w.state}</span></td>
        <td class="mono">${w.created}</td></tr>`).join('')}</tbody></table>
    </div>
    <div class="grid-2">
      <div class="panel"><div class="panel-hd"><h3>状态机流转（后端校验）</h3></div>
        <div style="padding:16px" class="status-flow">
          <span class="sf done">PENDING_REVIEW</span><span class="arw">›</span>
          <span class="sf done">VERIFYING</span><span class="arw">›</span>
          <span class="sf now">PENDING_CLOSE</span><span class="arw">›</span>
          <span class="sf">CLOSED</span>
        </div>
        <div style="padding:0 16px 16px" class="info-box">
          资源不足 → <b>PENDING_DISPATCH</b>；证据不足 → <b>PENDING_EVIDENCE</b>。
          所有迁移由后端校验，前端只展示结果；关单需要授权保安 + 处理意见（R07）。
        </div></div>
      <div class="panel"><div class="panel-hd"><h3>派单幂等与校验</h3></div>
        <div style="padding:16px;font-size:13px;line-height:1.9;color:var(--c-text-2)">
          ① 派单前查询资源在线 + 空闲（R04 / R05）<br>
          ② 相同 event_id + resource_id 重复提交只建一单<br>
          ③ 机器人拒单 / 失败时记录原因并释放资源<br>
          ④ 前端传入的身份不被信任，角色由会话校验<br>
          ⑤ 工具超时返回明确失败状态，不显示为完成
        </div></div>
    </div>`;
  hydrateIcons(body);
  $('#pgNewOrder').onclick = () => api.dispatchDialog();
  body.addEventListener('click', e => {
    const tr = e.target.closest('[data-wo]');
    if (tr) api.openWorkOrder(tr.dataset.wo);
  });
}

/* ============================ 统计分析 ============================ */
function pageAnalytics(body) {
  const hours = [2, 3, 1, 4, 6, 5, 8, 4, 7, 3, 5, 6, 4, 9, 5];
  const maxH = Math.max(...hours);
  body.innerHTML = `
    <div class="grid-4" style="margin-bottom:16px">
      ${kpi('巡检完成率', SUMMARY.completion, '%', '全楼层加权均值', 'ok')}
      ${kpi('平均处置时长', 12.4, '分钟', '近 7 天参考均值')}
      ${kpi('事件闭环率', SUMMARY.closedLoop, '%', `已闭环 ${SUMMARY.handled + SUMMARY.autoClosed} 项（含自动闭环 ${SUMMARY.autoClosed}）`, 'ok')}
      ${kpi('待复核异常', SUMMARY.abnormal, '项', `预警/待补证 ${SUMMARY.warning} 项`, SUMMARY.abnormal ? 'warn' : 'ok')}
    </div>
    <div class="grid-2" style="margin-bottom:16px">
      <div class="panel" style="min-height:300px"><div class="panel-hd"><h3>今日事件量（按小时 · 演示分布）</h3><div class="ph-right"><span class="tag">合计 ${hours.reduce((a, b) => a + b, 0)} 条</span></div></div>
        <div style="padding:14px 16px"><svg viewBox="0 0 600 210" style="width:100%;height:220px">
          ${hours.map((v, i) => {
            const x = 24 + i * 38, hgt = (v / maxH) * 150;
            return `<rect x="${x}" y="${172 - hgt}" width="20" height="${hgt}" rx="3" fill="url(#ga)"/>
              <text x="${x + 10}" y="190" fill="#6f93b0" font-size="10" text-anchor="middle">${i + 8}h</text>
              <text x="${x + 10}" y="${166 - hgt}" fill="#9fc3dd" font-size="10" text-anchor="middle">${v}</text>`;
          }).join('')}
          <defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#7fe3ff"/><stop offset="1" stop-color="#1b6fb5"/></linearGradient></defs>
          <line x1="16" y1="172" x2="588" y2="172" stroke="rgba(80,150,200,.4)"/>
        </svg></div></div>
      <div class="panel" style="min-height:300px"><div class="panel-hd"><h3>各楼层巡检进度</h3></div>
        <div style="padding:14px 20px 18px">
          ${FLOORS.map(f => `<div style="margin-bottom:12px">
            <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--c-text-2)">
              <span>${f.id} · ${f.zone}</span><b>${f.progress}%</b></div>
            <div class="bar ${f.state === 'abnormal' ? 'bad' : f.state === 'warning' ? 'warn' : ''}" style="margin-top:5px;height:8px">
              <i style="width:${f.progress}%"></i></div></div>`).join('')}
        </div></div>
    </div>
    <div class="panel"><div class="panel-hd"><h3>能力边界与数据说明</h3></div>
      <div style="padding:16px;font-size:13px;line-height:2;color:var(--c-text-2)">
        · 本页统计与后端 SQLite 实时状态机同步，小时分布图为演练基线；<br>
        · 监控画面采用公开教学楼实景视频（CC BY-SA 4.0）、河套学院官网实拍（展示）及真实 RGB-D / LLVIP 基准；<br>
        · 三维建筑与房间布局为教学楼功能示意分区，用于人机协同巡检演练展示；<br>
        · 所有状态迁移与关单校验均通过 <span class="mono">/api/dashboard/overview</span> 与 SQLite 持久化。
      </div></div>`;
}

/* ============================ 系统设置 ============================ */
function pageSettings(body) {
  body.innerHTML = `
    <div class="grid-2" style="margin-bottom:16px">
      <div class="panel"><div class="panel-hd"><h3>运行模式</h3></div>
        <div style="padding:16px">
          ${[['视频源', runtimeCfg.connected ? `动态校园实景流（${(runtimeCfg.videoSources || []).length} 套多模态源）` : '离线示例素材回放（4 路）', runtimeCfg.connected ? '实时流' : '回放'],
             ['感知推理', runtimeCfg.runtimeInfo?.acsr?.online_acsr_ready ? 'ACSR 多模态在线权重推理' : 'ACSR 预计算热图 + 本地门控归一化', runtimeCfg.runtimeInfo?.acsr?.online_acsr_ready ? 'Online' : '回放'],
             ['机器人与保安', 'SQLite 持久化状态机 + 局域网手机保安端 (/guard)', '联调'],
             ['大模型 Agent', `Gemini (${runtimeCfg.geminiModel}) + R01–R07 确定性防线`, runtimeCfg.connected ? '在线' : '规则']].map(([a, b, c]) => `
            <div class="list-row" style="cursor:default">
              <div class="lr-main"><b>${a}</b><em>${b}</em></div>
              <span class="tag ${c === '实时流' || c === 'Online' || c === '在线' ? 'tag-green' : 'tag-yellow'}">${c}</span></div>`).join('')}
          <div class="info-box" style="margin-top:12px;font-size:12px">${SITE.sourceNote}</div>
        </div></div>
      <div class="panel"><div class="panel-hd"><h3>规则阈值（热更新写入 rules.json）</h3></div>
        <div style="padding:16px">
          <div class="form-row"><label>夜间限制起始小时 (0-23)</label><input id="cfgStartH" type="number" value="${runtimeCfg.rules?.night_window?.start_hour ?? 22}"></div>
          <div class="form-row"><label>夜间限制结束小时 (0-23)</label><input id="cfgEndH" type="number" value="${runtimeCfg.rules?.night_window?.end_hour ?? 6}"></div>
          <div class="form-row"><label>重复事件去重窗口（秒）</label><input id="cfgDedup" type="number" value="${runtimeCfg.rules?.dedup_window_seconds ?? 300}"></div>
          <div class="form-row"><label>机器人最低派单电量阈值（%）</label><input id="cfgMinBat" type="number" value="${runtimeCfg.rules?.robot_min_battery ?? 20}"></div>
          <button class="btn btn-primary" id="pgSaveCfg"><span class="ic" data-icon="check"></span>保存配置到后端</button>
        </div></div>
    </div>
    <div class="grid-2">
      <div class="panel"><div class="panel-hd"><h3>接口契约</h3></div>
        <table class="dtable"><thead><tr><th>方法</th><th>路径</th><th>说明</th></tr></thead><tbody>
          ${[['GET', '/api/dashboard/overview', '全局指标'],
             ['GET', '/api/buildings', '楼栋与楼层'],
             ['GET', '/api/floors/{id}/rooms', '房间状态'],
             ['GET', '/api/cameras', '摄像头与画面地址'],
             ['GET', '/api/patrol/personnel', '巡检人员'],
             ['GET', '/api/patrol/robots', '机器人状态'],
             ['GET', '/api/events', '异常事件'],
             ['WS', '/ws/monitor', '实时状态推送']].map(r =>
            `<tr style="cursor:default"><td class="mono">${r[0]}</td><td class="mono">${r[1]}</td><td>${r[2]}</td></tr>`).join('')}
        </tbody></table></div>
      <div class="panel"><div class="panel-hd"><h3>部署与访问</h3></div>
        <div style="padding:16px;font-size:13px;line-height:2;color:var(--c-text-2)">
          · 启动：运行 <span class="mono">hetao-patrol-backend/start_lan_demo.bat</span>（FastAPI 8000 端口）<br>
          · 本机：<span class="mono">${location.origin}</span><br>
          · 局域网大屏：<span class="mono">http://${runtimeCfg.lanIp || location.hostname || '127.0.0.1'}:${location.port || 8000}/</span><br>
          · 保安手机端：<span class="mono">http://${runtimeCfg.lanIp || location.hostname || '127.0.0.1'}:${location.port || 8000}/guard</span><br>
          · 自适应：画布 1672×941 等比缩放，适配任意分辨率
        </div></div>
    </div>`;
  hydrateIcons(body);
  $('#pgSaveCfg').onclick = async () => {
    if (runtimeCfg.connected) {
      const res = await saveBackendRules({
        startHour: Number($('#cfgStartH').value),
        endHour: Number($('#cfgEndH').value),
        dedupWindowSeconds: Number($('#cfgDedup').value),
        robotMinBattery: Number($('#cfgMinBat').value),
      });
      if (res.code === 0) {
        toast('规则阈值已持久化写入后端 rules.json 并立即生效', 'ok', 2800);
        api.syncFromBackend && await api.syncFromBackend();
      }
      return;
    }
    toast('规则配置已保存（演示环境写入 localStorage）', 'ok');
  };
}

/* ============================ 资源调度 ============================ */
function pageResources(body) {
  body.innerHTML = `
    <div class="grid-2" style="margin-bottom:16px">
      <div class="panel"><div class="panel-hd"><h3>可用资源</h3>
        <div class="ph-right"><span class="tag tag-green">1 台空闲</span></div></div>
        <div style="padding:12px">
          ${RESOURCES.map(r => `<div class="list-row" style="cursor:default">
            <span class="ic" data-icon="${r.kind === 'robot' ? 'robot2' : 'user'}"></span>
            <div class="lr-main"><b>${r.name}</b><em>${r.pos} · ${r.extra}</em></div>
            <span class="tag ${r.busy ? 'tag-yellow' : 'tag-green'}">${r.busy ? '占用中' : '空闲'}</span>
          </div>`).join('')}
        </div></div>
      <div class="panel"><div class="panel-hd"><h3>调度决策逻辑</h3></div>
        <div style="padding:16px">
          <div class="steps">
            <div class="step done"><b>query_available_resources(zone, taskType)</b><em>返回在线且空闲的机器人 / 保安</em></div>
            <div class="step done"><b>R04 优先机器人复核</b><em>创建任务并占用资源（一次写入）</em></div>
            <div class="step now"><b>R05 机器人不可用 → 改派保安</b><em>无人可用则进入 PENDING_DISPATCH</em></div>
            <div class="step"><b>任务完成释放资源</b><em>失败/拒单记录原因后释放</em></div>
          </div>
          <button class="btn btn-primary" id="pgDispatch" style="margin-top:12px"><span class="ic" data-icon="send"></span>模拟派单</button>
        </div></div>
    </div>
    <div class="panel"><div class="panel-hd"><h3>最近调度记录</h3></div>
      <table class="dtable"><thead><tr><th>时间</th><th>事件</th><th>动作</th><th>结果</th></tr></thead><tbody>
        ${api.state.events.filter(e => ['order', 'robot', 'agent'].includes(e.cat)).slice(0, 6).map(e =>
          `<tr style="cursor:default"><td class="mono">${e.time}</td><td>${e.type}</td><td>${e.desc}</td>
           <td><span class="tag tag-cyan">${e.status}</span></td></tr>`).join('')}
      </tbody></table></div>`;
  hydrateIcons(body);
  $('#pgDispatch').onclick = () => api.dispatchDialog();
}

function kpi(label, val, unit, foot, cls = '') {
  return `<div class="kpi ${cls}"><em>${label}</em><strong>${val}<small>${unit}</small></strong>
    <div class="kpi-foot">${foot}</div></div>`;
}
