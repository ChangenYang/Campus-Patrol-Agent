/* =====================================================================
   图标库：24x24 建筑与指挥系统线性图标（统一 1.5px 描边，currentColor）
   ===================================================================== */
const BUILDING =
  '<rect x="3.5" y="4.5" width="17" height="15.5" rx="1.6"/>' +
  '<path d="M2 20h20M8 4.5V20M12 4.5v10.5M16 4.5V20M3.5 9.5h17M3.5 14.5h17"/>' +
  '<path d="M10 20v-4.2h4V20"/>';

const PLAN =
  '<rect x="3" y="3.5" width="18" height="17" rx="1.8"/>' +
  '<rect x="8.2" y="8.4" width="7.6" height="7.2" rx="1"/>' +
  '<path d="M3 12h5.2M15.8 12H21M12 3.5v4.9M12 15.6v4.9"/>';

const ROBOT =
  '<path d="M12 3v3"/><circle cx="12" cy="2.6" r="1"/>' +
  '<rect x="4.5" y="6.2" width="15" height="9.4" rx="2.6"/>' +
  '<path d="M7.8 10.6h8.4"/><circle cx="9.2" cy="10.6" r=".8" fill="currentColor" stroke="none"/>' +
  '<circle cx="14.8" cy="10.6" r=".8" fill="currentColor" stroke="none"/>' +
  '<path d="M6.5 15.6v2.2M17.5 15.6v2.2"/><circle cx="7.5" cy="19.2" r="1.5"/><circle cx="16.5" cy="19.2" r="1.5"/>';

const USERS =
  '<circle cx="9.2" cy="8.2" r="3.2"/><path d="M3.2 20c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5"/>' +
  '<path d="M16.2 6.2a3 3 0 0 1 0 5.8"/><path d="M17.4 14.8c2.1.6 3.4 2.2 3.4 4.4"/>';

const FULLSCREEN =
  '<path d="M4 9.2V4h5.2M20 14.8V20h-5.2M20 9.2V4h-5.2M4 14.8V20h5.2"/>';

const P = {
  building: BUILDING,
  plan: PLAN,
  timeline:
    '<path d="M6 4v16"/><circle cx="6" cy="6.5" r="1.6"/><circle cx="6" cy="12" r="1.6"/><circle cx="6" cy="17.5" r="1.6"/>' +
    '<path d="M10.5 6.5h9.5M10.5 12h7.5M10.5 17.5h9.5"/>',
  clipboard:
    '<rect x="5" y="4.2" width="14" height="16.8" rx="2.2"/><path d="M9 4.2V2.8h6v1.4"/>' +
    '<path d="M8.6 10.2h6.8M8.6 13.6h6.8M8.6 17h4.2"/>',
  'alert-tri':
    '<path d="M12 3.4l9.2 16.2H2.8z"/><path d="M12 9.2v4.6"/><path d="M12 16.6v.4"/>',
  'alert-fill':
    '<path d="M12 3.4l9.2 16.2H2.8z" fill="currentColor" stroke="none"/>' +
    '<path d="M12 9.2v4.6" stroke="#24141d" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M12 16.4v.4" stroke="#24141d" stroke-width="2.2" stroke-linecap="round"/>',
  layers:
    '<path d="M12 3.2l8.6 4.4L12 12 3.4 7.6z"/><path d="M3.4 12.2L12 16.6l8.6-4.4"/><path d="M3.4 16.4L12 20.8l8.6-4.4"/>',
  users: USERS,
  users3: USERS,
  robot: ROBOT,
  robot2: ROBOT,
  cctv:
    '<path d="M3.2 8.2l11.6-3.4 2.4 6.2-10.2 3.2z"/>' +
    '<path d="M16.2 8.2l4.4-1.2-1.2 4-2.2.6"/>' +
    '<path d="M7.5 14.2v5.3H3.5"/><circle cx="7.4" cy="10.4" r=".9" fill="currentColor" stroke="none"/>',
  livecam:
    '<rect x="2.6" y="6.6" width="12.8" height="10.2" rx="2.2"/><path d="M15.4 10.8l5.8-2.8v8.2l-5.8-2.8"/>',
  ai:
    '<path d="M12 2.8l8.2 4.6v9.2L12 21.2 3.8 16.6V7.4z"/><path d="M8.8 15.6l3.2-6.8 3.2 6.8"/><path d="M10.1 13.2h3.8"/>',
  chart2:
    '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7.8 16.6V11M12 16.6V7.6M16.2 16.6v-3.4"/>',
  bar:
    '<path d="M3 20.4h18"/><path d="M6.4 20.4v-6.2M11.4 20.4V5.6M16.4 20.4v-9"/>',
  monitor:
    '<rect x="2.6" y="4.2" width="18.8" height="12.6" rx="2.2"/><path d="M8 20.4h8M12 16.8v3.6"/>' +
    '<path d="M6.2 8.4h5.6M6.2 11.4h9.2M6.2 14.4h3.6"/>',
  cube:
    '<path d="M12 2.8l8.2 4.6v9.2L12 21.2 3.8 16.6V7.4z"/><path d="M3.8 7.4L12 12l8.2-4.6M12 12v9.2"/>',
  'chevron-up': '<path d="M6 14.6L12 8.6l6 6"/>',
  reset:
    '<path d="M4.4 12a7.6 7.6 0 1 0 2.6-5.7"/><path d="M4 4.2V10h5.6"/>',
  stack:
    '<path d="M12 2.8l8.4 4.2L12 11.2 3.6 7z"/><path d="M7.4 12.9l-3.8 1.9 8.4 4.2 8.4-4.2-3.8-1.9"/><path d="M7.4 17l-3.8 1.9 8.4 4.2 8.4-4.2L16.6 17"/>',
  slice:
    '<path d="M3 9l9-5 9 5-9 5-9-5z"/><path d="M3 15l9 5 9-5"/><path d="M3 12h18" stroke-dasharray="2.4 2.4"/>',
  cursor: '<path d="M5.2 3l13.6 8.6-6.2 1.3-2.6 6.1z"/>',
  route:
    '<circle cx="4.5" cy="17.5" r="2"/><circle cx="19.5" cy="6.5" r="2"/>' +
    '<path d="M6.5 17.5h4.5a3 3 0 0 0 3-3V9.5a3 3 0 0 1 3-3h.5"/>',
  layers2:
    '<path d="M12 2.8l8.4 4.2L12 11.2 3.6 7z"/><path d="M3.6 12.4l8.4 4.2 8.4-4.2"/><path d="M3.6 16.6l8.4 4.2 8.4-4.2"/>',
  eye:
    '<path d="M2.4 12S6 6.5 12 6.5 21.6 12 21.6 12 18 17.5 12 17.5 2.4 12 2.4 12z"/><circle cx="12" cy="12" r="2.7"/>',
  thermal:
    '<path d="M10 14V5.6a2 2 0 1 1 4 0V14a4 4 0 1 1-4 0z"/><circle cx="12" cy="17.6" r="1.7" fill="currentColor" stroke="none"/>',
  wave: '<path d="M2.6 12h2.2l1.9-5.2 2.7 12.4L11.9 9l2 6.2 1.6-3.2h5.9"/>',
  merge:
    '<circle cx="12" cy="12" r="2.4"/><path d="M12 2.8v6.6M12 14.6v6.6M3.4 7.4l5.2 3.2M20.6 7.4l-5.2 3.2M3.4 16.6l5.2-3.2M20.6 16.6l-5.2-3.2"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.9 2.9L16.4 9.2"/>',
  'user-add':
    '<circle cx="9.6" cy="8" r="3.4"/><path d="M3.4 20c0-3.3 2.8-5.7 6.2-5.7 1.3 0 2.5.3 3.5.9"/>' +
    '<path d="M17.4 13.4v5.4M14.7 16.1h5.4"/>',
  check: '<path d="M4.6 12.6l4.9 4.9L19.8 7"/>',
  download:
    '<path d="M12 3.4v11.2"/><path d="M7.8 10.6L12 14.8l4.2-4.2"/><path d="M4.2 17.4v2.6h15.6v-2.6"/>',
  pin:
    '<path d="M12 21.4s6.6-6.3 6.6-10.7A6.6 6.6 0 0 0 5.4 10.7C5.4 15.1 12 21.4 12 21.4z"/><circle cx="12" cy="10.6" r="2.4"/>',
  clock: '<circle cx="12" cy="12" r="8.8"/><path d="M12 7.2v5.2l3.6 2.1"/>',
  shield:
    '<path d="M12 2.8l7.6 2.9v6.2c0 4.7-3.1 8.2-7.6 9.6-4.5-1.4-7.6-4.9-7.6-9.6V5.7z"/><path d="M8.8 12l2.4 2.4 4-4.5"/>',
  info: '<circle cx="12" cy="12" r="8.8"/><path d="M12 11v5.4"/><path d="M12 7.8v.4"/>',
  battery: '<rect x="2.6" y="8" width="16.6" height="8" rx="2"/><path d="M21.4 10.6v2.8"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.6"/><path d="M15.6 15.6L21 21"/>',
  expand: FULLSCREEN,
  fullscreen: FULLSCREEN,
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  'arrow-left': '<path d="M15 4.8l-7.2 7.2L15 19.2"/>',
  'arrow-right': '<path d="M9 4.8l7.2 7.2L9 19.2"/>',
  gear:
    '<circle cx="12" cy="12" r="3.1"/>' +
    '<path d="M19.4 14.6a7.6 7.6 0 0 0 0-5.2l1.9-1.5-1.9-3.3-2.3.9a7.6 7.6 0 0 0-4.5-2.6L12 1.9h-.0L11.4 2.9a7.6 7.6 0 0 0-4.5 2.6l-2.3-.9L2.7 7.9l1.9 1.5a7.6 7.6 0 0 0 0 5.2l-1.9 1.5 1.9 3.3 2.3-.9a7.6 7.6 0 0 0 4.5 2.6l.6 1h-1.2"/>',
  diamond:
    '<path d="M12 2.8l9.2 9.2L12 21.2 2.8 12z"/><path d="M12 7.6l4.4 4.4L12 16.4 7.6 12z"/>',
  'alert-box':
    '<rect x="3" y="3" width="18" height="18" rx="3.2"/><path d="M12 7.4v6.2"/><path d="M12 16.9v.3"/>',
  'clipboard-list':
    '<rect x="5" y="4.2" width="14" height="16.8" rx="2.2"/><path d="M9 4.2V2.8h6v1.4"/>' +
    '<path d="M8.4 10.2h.2M8.4 13.6h.2M8.4 17h.2M11.2 10.2h4.6M11.2 13.6h4.6M11.2 17h3"/>',
  analytics:
    '<path d="M4 3.6v16.8h16.4"/><path d="M8 20.4v-5.6M12.4 20.4V8.6M16.8 20.4v-8.8"/>',
  home: '<path d="M3.4 11.2L12 4l8.6 7.2"/><path d="M5.6 10.6V20h12.8v-9.4"/><path d="M10 20v-5.2h4V20"/>',
  moon: '<path d="M20.4 14.6A8.6 8.6 0 0 1 9.4 3.6a8.8 8.8 0 1 0 11 11z"/>',
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.4v2.2M12 19.4v2.2M4.8 4.8l1.6 1.6M17.6 17.6l1.6 1.6M2.4 12h2.2M19.4 12h2.2M4.8 19.2l1.6-1.6M17.6 6.4l1.6-1.6"/>',
  play: '<path d="M8 4.8l11 7.2-11 7.2z"/>',
  pause: '<path d="M8.4 5v14M15.6 5v14"/>',
  target: '<circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="3.2"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3"/>',
  send: '<path d="M21 3.2L10.4 13.8"/><path d="M21 3.2l-6.6 17.6-4-7-7-4z"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20.4c0-3.7 3.2-6.4 7.2-6.4s7.2 2.7 7.2 6.4"/>',
  lock: '<rect x="4.6" y="10.4" width="14.8" height="9.8" rx="2.2"/><path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.6 0v2.6"/>',
  filter: '<path d="M3.4 5.4h17.2l-6.6 7.8V20l-4-2.2v-4.6z"/>'
};

export function icon(name, cls = '') {
  const body = P[name] || P.info;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${cls}">${body}</svg>`;
}

/** 把 <span data-icon="xxx"> 全部填充为 svg */
export function hydrateIcons(root = document) {
  if (!root) return;
  root.querySelectorAll('[data-icon]').forEach(el => {
    if (el.dataset.iconDone) return;
    el.innerHTML = icon(el.dataset.icon);
    el.dataset.iconDone = '1';
  });
}
