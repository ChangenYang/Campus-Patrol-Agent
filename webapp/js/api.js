/* =====================================================================
   前后端联调桥接层 (api.js)
   - 对接 FastAPI 真实后端 (/api/dashboard/overview, /api/video/*, /api/agent/*, /ws/monitor)
   - 保持离线静态演示兼容性：后端不可达时自动回退本地模拟数据，后端可达时全面启用真实 SQLite + 视频流 + Gemini Agent
   ===================================================================== */

export const runtimeCfg = {
  connected: false,
  lanIp: location.hostname,
  provider: localStorage.getItem('hetao_provider') || 'gemini',
  geminiKey: localStorage.getItem('hetao_gemini_key') || '',
  geminiModel: localStorage.getItem('hetao_gemini_model') || 'gemini-2.5-flash',
  inferenceMode: localStorage.getItem('hetao_inference_mode') || 'acsr_online',
  videoSources: [],
  runtimeInfo: null,
  rules: null,
};

async function reqJson(url, opts = {}) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.json();
}

export async function fetchOverview() {
  const res = await reqJson('/api/dashboard/overview');
  if (res && res.code === 0 && res.data) {
    runtimeCfg.connected = true;
    runtimeCfg.lanIp = res.data.lan_ip || location.hostname;
    runtimeCfg.videoSources = res.data.video_sources || [];
    runtimeCfg.runtimeInfo = res.data.runtime || null;
    runtimeCfg.rules = res.data.rules || null;
    return res.data;
  }
  throw new Error(res?.message || 'overview failed');
}

export async function switchCameraVideoSource(cameraId, sourceId) {
  return await reqJson(`/api/cameras/${encodeURIComponent(cameraId)}/source`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_id: sourceId }),
  });
}

export async function switchCameraMode(cameraId, mode) {
  return await reqJson(`/api/cameras/${encodeURIComponent(cameraId)}/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
}

export async function uploadCameraVideo(cameraId, file) {
  const fd = new FormData();
  fd.append('video_file', file);
  return await reqJson(`/api/cameras/${encodeURIComponent(cameraId)}/upload_video`, {
    method: 'POST',
    body: fd,
  });
}

export async function triggerAgentInspect({ cameraId = 'C12-F3-R02', prompt = '', simTime = '', inferenceMode = '' } = {}) {
  return await reqJson('/api/agent/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      camera_id: cameraId,
      prompt: prompt || `请检查 ${cameraId} 最新动态画面，严格按照夜间巡检规则完成研判与资源调度。`,
      sim_time: simTime || undefined,
      inference_mode: inferenceMode || runtimeCfg.inferenceMode || undefined,
      provider: runtimeCfg.provider,
      gemini_api_key: runtimeCfg.geminiKey || undefined,
      gemini_model: runtimeCfg.geminiModel || undefined,
    }),
  });
}

export async function dispatchBackendTask({ eventId, resourceId, taskType = 'ROBOT_VERIFY', note = '' }) {
  return await reqJson('/api/tasks/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: eventId, resource_id: resourceId, task_type: taskType, note }),
  });
}

export async function setRobotStatus(robotId, { online, status, battery, autoReassign = true }) {
  return await reqJson(`/api/patrol/robots/${encodeURIComponent(robotId)}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ online, status, battery, auto_reassign: autoReassign }),
  });
}

export async function sendRobotReport(eventId, robotId = 'R-01', note = '') {
  return await reqJson('/api/robot/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: eventId, robot_id: robotId, note: note || undefined }),
  });
}

export async function sendGuardAction({ eventId, token, action, comment = '' }) {
  return await reqJson('/api/guard/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_id: eventId, token, action, comment }),
  });
}

export async function saveBackendRules({ startHour, endHour, dedupWindowSeconds, robotMinBattery }) {
  return await reqJson('/api/settings/rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      start_hour: startHour,
      end_hour: endHour,
      dedup_window_seconds: dedupWindowSeconds,
      robot_min_battery: robotMinBattery,
    }),
  });
}

export async function pingGeminiApi(apiKey, model) {
  return await reqJson('/api/test/gemini_ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, model }),
  });
}

export async function resetBackendDemo() {
  return await reqJson('/api/sim/reset', { method: 'POST' });
}

export async function runRobotViewAcsr({
  eventKey = 'night_ev_1',
  cameraId = 'C12-F3-R02',
  sourceId = 'campus_lab_tour',
  profile = 'indoor_rgbd',
  zoneId = 'F03-R02',
} = {}) {
  return await reqJson('/api/acsr/robot_view_infer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event_key: eventKey,
      camera_id: cameraId,
      source_id: sourceId,
      profile,
      zone_id: zoneId,
    }),
  });
}

export async function listDemoVideos() {
  return await reqJson('/api/demo_videos');
}

export function connectMonitorWS(onUpdate) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/ws/monitor`;
  let ws;
  const start = () => {
    try {
      ws = new WebSocket(url);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type && msg.type !== 'connected') onUpdate(msg);
        } catch (_) {}
      };
      ws.onclose = () => {
        if (runtimeCfg.connected) setTimeout(start, 3000);
      };
    } catch (_) {}
  };
  start();
}
