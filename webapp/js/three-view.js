/* =====================================================================
   深圳河套学院（SLAI）教学科研综合楼 · 真实可交互建筑三维数字孪生引擎
   - 离线程序化 Canvas PBR 贴图（补全 GLB 米制三平面 UV：幕墙玻璃暖光、
     炭灰拉丝铝挺、石材/陶板接缝凹凸、屋顶光伏硅片、建筑折边锐化）
   - 真实河套学院外观标识（南广场白花岗岩 SLAI 标志墙、入口洋红玻璃门楣、
     屋顶“深圳河套学院 SLAI”标识、中央“回”字形生态庭院灯光）
   - 动态交互：平滑楼层拆解、上层半透明剖切聚焦、异常/预警房间脉冲、
     三维走廊巡检路线与实时移动机器人、世界坐标实时投影浮标、跨容器复用
   ===================================================================== */
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from '../vendor/three/jsm/environments/RoomEnvironment.js';

const FLOOR_KEYS = ['FLOOR_B1', 'FLOOR_01', 'FLOOR_02', 'FLOOR_03', 'FLOOR_04', 'FLOOR_05', 'FLOOR_06'];
const FLOOR_ELEV = {
  FLOOR_B1: -4.8,
  FLOOR_01: 0.0,
  FLOOR_02: 5.8,
  FLOOR_03: 10.6,
  FLOOR_04: 15.4,
  FLOOR_05: 20.2,
  FLOOR_06: 25.0
};

/* ---------------- 1. 程序化离线 PBR 纹理库（缓存复用） ---------------- */
let _texCache = null;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTex(canvas, isColor = true, repeatX = 1, repeatY = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.anisotropy = 8;
  t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function getProceduralTextures() {
  if (_texCache) return _texCache;
  const rand = seededRand(20261128);

  /* 1) 石材 / 陶板接缝与微颗粒（Limestone / Porcelain / Paving） */
  const buildStone = (baseRgb, seamRgb, cols, rows, speckleAmt, seed) => {
    const r = seededRand(seed);
    const [c, g] = makeCanvas(512, 512);
    const [cb, gb] = makeCanvas(512, 512);
    g.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
    g.fillRect(0, 0, 512, 512);
    gb.fillStyle = '#c8c8c8';
    gb.fillRect(0, 0, 512, 512);

    const cw = 512 / cols, ch = 512 / rows;
    for (let row = 0; row < rows; row++) {
      const offset = (row % 2) * (cw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const delta = (r() - 0.5) * 14;
        const x = col * cw + offset, y = row * ch;
        g.fillStyle = `rgb(${Math.round(baseRgb[0] + delta)},${Math.round(baseRgb[1] + delta)},${Math.round(baseRgb[2] + delta)})`;
        g.fillRect(x + 2, y + 2, cw - 4, ch - 4);
        const bv = Math.round(196 + (r() - 0.5) * 20);
        gb.fillStyle = `rgb(${bv},${bv},${bv})`;
        gb.fillRect(x + 2, y + 2, cw - 4, ch - 4);
      }
    }
    // 矿物颗粒
    for (let i = 0; i < 4200; i++) {
      const x = r() * 512, y = r() * 512, sz = 1 + r() * 2;
      const d = (r() - 0.5) * speckleAmt;
      g.fillStyle = d > 0 ? `rgba(255,255,255,${d * 0.012})` : `rgba(10,16,24,${-d * 0.015})`;
      g.fillRect(x, y, sz, sz);
      gb.fillStyle = d > 0 ? 'rgba(230,230,230,.18)' : 'rgba(120,120,120,.22)';
      gb.fillRect(x, y, sz, sz);
    }
    // 实体灰缝
    g.strokeStyle = `rgba(${seamRgb[0]},${seamRgb[1]},${seamRgb[2]},0.78)`;
    g.lineWidth = 3;
    gb.strokeStyle = '#383838';
    gb.lineWidth = 3.5;
    for (let row = 0; row <= rows; row++) {
      const y = row * ch;
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
      gb.beginPath(); gb.moveTo(0, y); gb.lineTo(512, y); gb.stroke();
    }
    for (let row = 0; row < rows; row++) {
      const offset = (row % 2) * (cw * 0.5);
      for (let col = 0; col <= cols; col++) {
        const x = (col * cw + offset) % 512;
        g.beginPath(); g.moveTo(x, row * ch); g.lineTo(x, (row + 1) * ch); g.stroke();
        gb.beginPath(); gb.moveTo(x, row * ch); gb.lineTo(x, (row + 1) * ch); gb.stroke();
      }
    }
    return { map: toTex(c, true), bump: toTex(cb, false) };
  };

  /* 2) 深炭灰拉丝铝型材（Mullion / Aluminium） */
  const [cm, gm] = makeCanvas(128, 512);
  const [cmb, gmb] = makeCanvas(128, 512);
  gm.fillStyle = '#252c36'; gm.fillRect(0, 0, 128, 512);
  gmb.fillStyle = '#808080'; gmb.fillRect(0, 0, 128, 512);
  for (let x = 0; x < 128; x++) {
    const v = 34 + Math.round((rand() - 0.5) * 14);
    gm.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    gm.fillRect(x, 0, 1, 512);
    const bv = 128 + Math.round((rand() - 0.5) * 44);
    gmb.fillStyle = `rgb(${bv},${bv},${bv})`;
    gmb.fillRect(x, 0, 1, 512);
  }

  /* 3) 玻璃幕墙分格 + 室内暖光透窗（Glazing） */
  const [cg, gg] = makeCanvas(512, 512);
  const [cge, gge] = makeCanvas(512, 512);
  gg.fillStyle = '#182b3e';
  gg.fillRect(0, 0, 512, 512);
  gge.fillStyle = '#05080d';
  gge.fillRect(0, 0, 512, 512);

  const gCols = 4, gRows = 2;
  const gw = 512 / gCols, gh = 512 / gRows;
  for (let row = 0; row < gRows; row++) {
    for (let col = 0; col < gCols; col++) {
      const x = col * gw, y = row * gh;
      // 玻璃冷色天空过渡反射
      const grad = gg.createLinearGradient(x, y, x, y + gh);
      grad.addColorStop(0, '#2c4c6b');
      grad.addColorStop(0.45, '#193148');
      grad.addColorStop(1, '#102030');
      gg.fillStyle = grad;
      gg.fillRect(x + 3, y + 3, gw - 6, gh - 6);

      // 随机 38% 窗格有室内暖色办公/实验室灯光
      const lit = rand();
      if (lit < 0.38) {
        const warm = lit < 0.24 ? 'rgba(255,214,154,0.88)' : 'rgba(208,234,255,0.68)';
        const eGrad = gge.createLinearGradient(x, y + 18, x, y + gh - 12);
        eGrad.addColorStop(0, warm);
        eGrad.addColorStop(0.55, lit < 0.24 ? 'rgba(220,164,98,0.52)' : 'rgba(128,184,228,0.34)');
        eGrad.addColorStop(1, 'rgba(30,40,56,0.12)');
        gge.fillStyle = eGrad;
        gge.fillRect(x + 9, y + 20, gw - 18, gh - 34);
        // 天花板线性灯带
        gge.fillStyle = 'rgba(255,244,222,0.92)';
        gge.fillRect(x + 16, y + 24, gw - 32, 6);
        // 室内桌面/百叶暗部层次
        gge.fillStyle = 'rgba(12,18,28,0.55)';
        gge.fillRect(x + 9, y + gh - 44, gw - 18, 22);
      } else {
        // 暗窗仍有微弱室内层次
        gge.fillStyle = 'rgba(34,58,84,0.22)';
        gge.fillRect(x + 10, y + 24, gw - 20, gh - 44);
      }

      // 横明框与结构胶缝
      gg.strokeStyle = '#0e1722';
      gg.lineWidth = 4;
      gg.strokeRect(x + 2, y + 2, gw - 4, gh - 4);
      gg.fillStyle = 'rgba(18,28,40,0.68)';
      gg.fillRect(x + 3, y + gh * 0.22, gw - 6, 4);
    }
  }

  /* 4) 屋顶单晶硅光伏阵列纹理（PV） */
  const [cpv, gpv] = makeCanvas(256, 256);
  gpv.fillStyle = '#0d1d34';
  gpv.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 4; c++) {
      const shade = 14 + Math.round(rand() * 8);
      gpv.fillStyle = `rgb(${shade},${shade + 18},${shade + 42})`;
      gpv.fillRect(c * 64 + 3, r * 42.6 + 2.5, 58, 37.6);
      // 细银主栅线
      gpv.fillStyle = 'rgba(180,212,240,0.26)';
      gpv.fillRect(c * 64 + 20, r * 42.6 + 3, 1, 36);
      gpv.fillRect(c * 64 + 44, r * 42.6 + 3, 1, 36);
    }
  }
  gpv.strokeStyle = 'rgba(190,210,228,0.55)';
  gpv.lineWidth = 4;
  gpv.strokeRect(2, 2, 252, 252);

  /* 5) 屋顶浅灰现代混凝土屋面微颗粒（对齐实拍航拍浅灰屋面，衬托洋红跑道与蓝色球场） */
  const [croof, groof] = makeCanvas(256, 256);
  groof.fillStyle = '#9aa6b4';
  groof.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3200; i++) {
    const v = 148 + Math.round((rand() - 0.5) * 26);
    groof.fillStyle = `rgb(${v},${v + 5},${v + 11})`;
    groof.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  groof.strokeStyle = 'rgba(84,96,110,0.36)';
  groof.lineWidth = 2;
  for (let k = 0; k <= 256; k += 64) {
    groof.beginPath(); groof.moveTo(k, 0); groof.lineTo(k, 256); groof.stroke();
    groof.beginPath(); groof.moveTo(0, k); groof.lineTo(256, k); groof.stroke();
  }

  _texCache = {
    limestone: buildStone([186, 184, 176], [96, 102, 110], 4, 8, 22, 101),
    porcelain: buildStone([218, 220, 224], [126, 134, 144], 4, 8, 12, 202),
    paving: buildStone([116, 124, 134], [62, 70, 80], 6, 6, 26, 303),
    granite: buildStone([228, 232, 236], [176, 182, 188], 2, 4, 34, 404),
    mullionMap: toTex(cm, true),
    mullionBump: toTex(cmb, false),
    glazingMap: toTex(cg, true),
    glazingEmissive: toTex(cge, true),
    pvMap: toTex(cpv, true),
    roofMap: toTex(croof, true)
  };
  return _texCache;
}

/* ---------------- 2. 为无 UV 的 GLB 网格生成米制三平面 UV ---------------- */
function ensureMetricBoxUVs(mesh, tileMeters = 4.0) {
  let geom = mesh.geometry;
  if (!geom || !geom.attributes.position) return;
  if (geom.attributes.uv) return;
  if (geom.index) {
    geom = geom.toNonIndexed();
    mesh.geometry = geom;
  }
  const pos = geom.attributes.position;
  let norm = geom.attributes.normal;
  if (!norm) {
    geom.computeVertexNormals();
    norm = geom.attributes.normal;
  }
  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  const inv = 1 / tileMeters;

  for (let i = 0; i < count; i += 3) {
    // 以三角面法线主轴决定投影平面，确保整面纹理连续无拉伸
    const nx = Math.abs(norm.getX(i) + norm.getX(i + 1) + norm.getX(i + 2));
    const ny = Math.abs(norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2));
    const nz = Math.abs(norm.getZ(i) + norm.getZ(i + 1) + norm.getZ(i + 2));

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const x = pos.getX(idx), y = pos.getY(idx), z = pos.getZ(idx);
      let u = 0, v = 0;
      if (ny >= nx && ny >= nz) {
        u = x * inv; v = z * inv;
      } else if (nx >= nz) {
        u = z * inv; v = y * inv;
      } else {
        u = x * inv; v = y * inv;
      }
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/* ---------------- 3. 深圳河套学院真实建筑标识纹理 ---------------- */
function createFriezeTexture() {
  const [c, g] = makeCanvas(1600, 110);
  const bg = g.createLinearGradient(0, 0, 1600, 0);
  bg.addColorStop(0, '#6e1146');
  bg.addColorStop(0.5, '#9d1b63');
  bg.addColorStop(1, '#6e1146');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1600, 110);

  // 顶部与底部精细金属饰边
  g.fillStyle = 'rgba(255,214,234,0.35)';
  g.fillRect(0, 0, 1600, 3);
  g.fillRect(0, 107, 1600, 3);

  // 左侧理念词、中间校名、右侧理念词（参照真实入口门楣风格）
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(255,230,242,0.78)';
  g.font = '600 26px "Segoe UI","Microsoft YaHei",sans-serif';
  g.textAlign = 'left';
  g.fillText('Lead 砺行   ·   Audacity 敢为', 46, 56);

  g.fillStyle = '#ffffff';
  g.font = '700 34px "Microsoft YaHei","HarmonyOS Sans SC",sans-serif';
  g.textAlign = 'center';
  g.fillText('深圳河套学院  ·  SHENZHEN LOOP AREA INSTITUTE', 800, 56);

  g.fillStyle = 'rgba(255,230,242,0.78)';
  g.font = '600 24px "Segoe UI","Microsoft YaHei",sans-serif';
  g.textAlign = 'right';
  g.fillText('From 0 to 1, Onto ∞   SLAI', 1554, 56);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createRoofSignTexture() {
  const [c, g] = makeCanvas(1400, 128);
  g.fillStyle = '#141e2c';
  g.fillRect(0, 0, 1400, 128);
  g.strokeStyle = 'rgba(154,196,236,0.45)';
  g.lineWidth = 4;
  g.strokeRect(4, 4, 1392, 120);

  // 左侧 SLAI 紫红识别条
  const bar = g.createLinearGradient(0, 22, 0, 106);
  bar.addColorStop(0, '#df428c');
  bar.addColorStop(1, '#9f1d62');
  g.fillStyle = bar;
  g.fillRect(40, 24, 14, 80);

  g.fillStyle = '#f2f7fd';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = '700 54px "Microsoft YaHei","HarmonyOS Sans SC",sans-serif';
  g.fillText('深圳河套学院', 82, 64);

  g.fillStyle = '#8ec5f4';
  g.font = '600 34px "Bahnschrift","Segoe UI",sans-serif';
  g.fillText('SHENZHEN LOOP AREA INSTITUTE  ·  SLAI', 470, 66);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* 实拍航拍对齐：屋顶蓝色运动场（篮球场 + 网球/羽毛球场白线纹理） */
function createCourtTexture(isBasketball = true) {
  const [c, g] = makeCanvas(512, 256);
  g.fillStyle = '#177bd4';
  g.fillRect(0, 0, 512, 256);
  // 外圈浅蓝缓冲区
  g.fillStyle = '#2591ea';
  g.fillRect(22, 18, 468, 220);
  g.strokeStyle = 'rgba(245,250,255,0.92)';
  g.lineWidth = 4;
  g.strokeRect(22, 18, 468, 220);
  // 中线
  g.beginPath(); g.moveTo(256, 18); g.lineTo(256, 238); g.stroke();
  if (isBasketball) {
    g.beginPath(); g.arc(256, 128, 34, 0, Math.PI * 2); g.stroke();
    // 两侧三秒区与三分弧
    g.strokeRect(22, 82, 88, 92);
    g.strokeRect(402, 82, 88, 92);
    g.beginPath(); g.arc(62, 128, 84, -Math.PI * 0.42, Math.PI * 0.42); g.stroke();
    g.beginPath(); g.arc(450, 128, 84, Math.PI * 0.58, Math.PI * 1.42); g.stroke();
  } else {
    g.strokeRect(22, 46, 468, 164);
    g.beginPath(); g.moveTo(132, 46); g.lineTo(132, 210); g.stroke();
    g.beginPath(); g.moveTo(380, 46); g.lineTo(380, 210); g.stroke();
    g.beginPath(); g.moveTo(132, 128); g.lineTo(380, 128); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* 实拍航拍对齐：中庭立面竖幅洋红 SLAI 精神条幅 */
function createCourtyardBannerTexture(chars = ['创', '新', '·', '砺', '行']) {
  const [c, g] = makeCanvas(160, 640);
  const bg = g.createLinearGradient(0, 0, 0, 640);
  bg.addColorStop(0, '#c8206c');
  bg.addColorStop(0.5, '#ad1a5e');
  bg.addColorStop(1, '#7e1245');
  g.fillStyle = bg;
  g.fillRect(0, 0, 160, 640);
  g.strokeStyle = 'rgba(255,220,238,0.45)';
  g.lineWidth = 4;
  g.strokeRect(6, 6, 148, 628);

  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 56px "Microsoft YaHei","HarmonyOS Sans SC",sans-serif';
  chars.forEach((ch, idx) => {
    g.fillText(ch, 80, 108 + idx * 92);
  });
  g.fillStyle = 'rgba(255,228,242,0.92)';
  g.font = '700 28px "Bahnschrift","Segoe UI",sans-serif';
  g.fillText('SLAI', 80, 586);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* ---------------- 4. 3D 巡检机器人精细模型构建 ---------------- */
function createRobotMesh(colorHex = 0x48c78e) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe6eef6, roughness: 0.28, metalness: 0.22 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1d2734, roughness: 0.42, metalness: 0.55 });
  const glowMat = new THREE.MeshBasicMaterial({ color: colorHex });

  // 底盘
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55, 1.55), darkMat);
  base.position.y = 0.42;
  g.add(base);

  // 白色机身外壳
  const shell = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.72, 1.38), bodyMat);
  shell.position.y = 1.02;
  g.add(shell);

  // 顶部云台与激光雷达
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.52, 12), darkMat);
  mast.position.y = 1.62;
  g.add(mast);

  const lidar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.24, 16), darkMat);
  lidar.position.y = 1.98;
  g.add(lidar);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.045, 8, 24), glowMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.98;
  g.add(ring);

  // 地面定位光圈
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.25, 28),
    new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.06;
  g.add(halo);

  // 车载夜间探照灯 + 体积光锥（黑夜模式自动点亮，沿机器人前进方向 +Z 照明）
  const headlamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.14, 0.08),
    new THREE.MeshBasicMaterial({ color: 0xfff3d1 })
  );
  headlamp.position.set(0, 1.18, 0.72);
  g.add(headlamp);

  const beamCone = new THREE.Mesh(
    new THREE.ConeGeometry(3.8, 15.5, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xbfe4ff,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  beamCone.rotation.x = -Math.PI / 2;
  beamCone.position.set(0, 1.12, 8.4);
  beamCone.visible = false;
  g.add(beamCone);

  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0.5, 18.0);
  g.add(spotTarget);

  const spotLight = new THREE.SpotLight(0xd9f0ff, 0, 38, Math.PI * 0.28, 0.45, 1.2);
  spotLight.position.set(0, 1.35, 0.8);
  spotLight.target = spotTarget;
  g.add(spotLight);

  g.userData.isHelper = true;
  g.userData.ringMat = glowMat;
  g.userData.baseColor = colorHex;
  g.userData.beamCone = beamCone;
  g.userData.spotLight = spotLight;
  g.traverse(o => { o.userData.isHelper = true; });
  return g;
}

/* ---------------- 4b. 3D 夜间逗留人员剪影与热成像告警信标 ---------------- */
function createLoiterPersonMesh(colorHex = 0xef5366) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: new THREE.Color(colorHex),
    emissiveIntensity: 0.75,
    roughness: 0.35,
    metalness: 0.15
  });
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.92, 12), bodyMat);
  legs.position.y = 0.46;
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.25, 0.78, 12), bodyMat);
  torso.position.y = 1.28;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 12), bodyMat);
  head.position.y = 1.88;

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.35, 28),
    new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.08;

  const pulseRing = new THREE.Mesh(
    new THREE.RingGeometry(1.5, 1.9, 28),
    new THREE.MeshBasicMaterial({ color: 0xffb36b, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
  );
  pulseRing.rotation.x = -Math.PI / 2;
  pulseRing.position.y = 0.09;

  const glow = new THREE.PointLight(colorHex, 2.2, 14, 1.6);
  glow.position.set(0, 1.6, 0);

  g.add(legs, torso, head, ring, pulseRing, glow);
  g.userData.isHelper = true;
  g.userData.pulseRing = pulseRing;
  g.traverse(o => { o.userData.isHelper = true; });
  return g;
}

/* ---------------- 5. 楼层外框轮廓线 + 走廊巡检路径工具 ---------------- */
function createFloorOutline(colorHex = 0x6cb8f0) {
  const grp = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.82 });
  const makeRect = (hx, hz, y) => {
    const pts = [
      new THREE.Vector3(-hx, y, -hz),
      new THREE.Vector3(hx, y, -hz),
      new THREE.Vector3(hx, y, hz),
      new THREE.Vector3(-hx, y, hz),
      new THREE.Vector3(-hx, y, -hz)
    ];
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
  };
  grp.add(makeRect(79.1, 49.1, 0.25));
  grp.add(makeRect(79.1, 49.1, 4.65));
  grp.add(makeRect(34.7, 13.7, 0.25));
  grp.traverse(o => { o.userData.isHelper = true; });
  return grp;
}

function buildCorridorPath(yLocal = 0.48, withBranch = false) {
  // 实测中庭回廊中心线：外边 X±40 Z±21，内洞 X±35 Z±14 -> 中心线 X±37.5 Z±17.5
  const pts = [
    new THREE.Vector3(-37.5, yLocal, 17.5),
    new THREE.Vector3(37.5, yLocal, 17.5),
    new THREE.Vector3(37.5, yLocal, -17.5),
    new THREE.Vector3(-37.5, yLocal, -17.5),
    new THREE.Vector3(-37.5, yLocal, 17.5)
  ];
  const samples = [];
  const segLen = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = a.distanceTo(b);
    const steps = Math.max(8, Math.round(len / 2.2));
    for (let s = 0; s < steps; s++) {
      const p = a.clone().lerp(b, s / steps);
      if (samples.length) total += p.distanceTo(samples[samples.length - 1]);
      samples.push(p);
      segLen.push(total);
    }
  }
  total += pts[0].distanceTo(samples[samples.length - 1]);
  samples.push(pts[0].clone());
  segLen.push(total);

  const grp = new THREE.Group();
  const tubeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.08), 120, 0.22, 6, false);
  const tubeMat = new THREE.MeshBasicMaterial({ color: 0x48c78e, transparent: true, opacity: 0.78 });
  grp.add(new THREE.Mesh(tubeGeo, tubeMat));

  // F03-R02 复核支路（实测门洞 X=-28, Z=17.5 -> 24.5）
  if (withBranch) {
    const bPts = [new THREE.Vector3(-28, yLocal, 17.5), new THREE.Vector3(-28, yLocal, 26.5)];
    const bGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bPts), 16, 0.24, 6, false);
    grp.add(new THREE.Mesh(bGeo, new THREE.MeshBasicMaterial({ color: 0xef6978, transparent: true, opacity: 0.9 })));
  }
  grp.traverse(o => { o.userData.isHelper = true; });

  const sampleAt = (dist) => {
    const d = ((dist % total) + total) % total;
    let lo = 0, hi = segLen.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (segLen[mid] <= d) lo = mid; else hi = mid;
    }
    const span = Math.max(1e-5, segLen[hi] - segLen[lo]);
    const t = (d - segLen[lo]) / span;
    const pos = samples[lo].clone().lerp(samples[hi], t);
    const dir = samples[hi].clone().sub(samples[lo]).normalize();
    return { pos, dir };
  };

  return { group: grp, total, sampleAt };
}

/* =====================================================================
   主查看器工厂函数（支持主页与全屏工作台无损迁移复用）
   ===================================================================== */
export function createViewer(container, opts = {}) {
  let hostEl = container;
  const callbacks = {
    onPick: opts.onPick || null,
    onSelect: opts.onSelect || null,
    onProject: opts.onProject || null,
    onCompass: opts.onCompass || null,
    onInteract: opts.onInteract || null,
    onRobotEncounter: opts.onRobotEncounter || null
  };

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x091524, 0.00115);

  const camera = new THREE.PerspectiveCamera(40, 1, 1, 2500);
  camera.position.set(112, 86, 152);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  hostEl.appendChild(renderer.domElement);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.rotateSpeed = 0.78;
  controls.zoomSpeed = 0.88;
  controls.panSpeed = 0.85;
  controls.screenSpacePanning = true;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minPolarAngle = 0.14;
  controls.minDistance = 42;
  controls.maxDistance = 460;
  controls.target.set(0, 14, 4);

  controls.addEventListener('start', () => {
    cameraTargetAnim = null;
    if (callbacks.onInteract) callbacks.onInteract(true);
  });
  controls.addEventListener('end', () => {
    if (callbacks.onInteract) callbacks.onInteract(false);
  });

  /* ---------------- 建筑级中性三点布光（去廉价蓝光过曝） ---------------- */
  const hemi = new THREE.HemisphereLight(0xd9ecff, 0x162436, 1.05);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff6ea, 2.55);
  key.position.set(110, 185, 130);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.camera.near = 20;
  key.shadow.camera.far = 650;
  const sd = 175;
  key.shadow.camera.left = -sd; key.shadow.camera.right = sd;
  key.shadow.camera.top = sd; key.shadow.camera.bottom = -sd;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x7eb8ec, 0.95);
  rim.position.set(-140, 88, -125);
  scene.add(rim);

  // 入口暖光补光（3000K）+ 中央“回”字形庭院傍晚暖光（还原实拍夜景中庭亮灯层次）
  const entranceLight = new THREE.PointLight(0xffdfb0, 1.6, 55, 1.5);
  entranceLight.position.set(0, 4.2, 53.5);
  scene.add(entranceLight);

  const courtyardLight = new THREE.PointLight(0xffd28e, 2.1, 105, 1.3);
  courtyardLight.position.set(0, 16.5, 0);
  scene.add(courtyardLight);

  /* ---------------- 周边城市基地与克制坐标格 ---------------- */
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x0b1625, roughness: 0.92, metalness: 0.06 });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(480, 72), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -4.92;
  ground.receiveShadow = true;
  ground.userData.isHelper = true;
  scene.add(ground);

  const grid = new THREE.GridHelper(540, 45, 0x1f3a56, 0x122438);
  grid.position.y = -4.88;
  grid.material.transparent = true;
  grid.material.opacity = 0.42;
  grid.userData.isHelper = true;
  scene.add(grid);

  const state = {
    floors: {},
    floorIndex: {},
    originalPos: new Map(),
    floorTargetY: new Map(),
    floorOutline: {},
    floorMats: {},        // floorName -> Set<Material>
    roomNodes: {},        // F03-R02 -> Object3D
    roomBeacons: {},      // F03-R02 -> Mesh
    anchors: [],          // 3D -> 2D 投影锚点表
    selected: 'FLOOR_03',
    explode: !!opts.explode,
    slice: !!opts.slice,
    nightMode: false,
    followRobot: null,      // 'R-01' | null
    followView: 'chase',    // 'chase' | 'fpv'
    patrolPaused: false,
    layers: {
      route: true,
      cameras: false,
      robots: true,
      guards: false
    },
    meshes: 0,
    tris: 0,
    loaded: false,
    active: true,
    root: null,
    size: null
  };

  let routeGroups = [];
  let robotRunners = [];
  let nightEventItems = [];
  let activeEncounterKey = null;
  let encounterHoldSec = 0;
  let cameraTargetAnim = null;
  const followCamPos = new THREE.Vector3();
  const followLookAt = new THREE.Vector3();
  const smoothedDir = new THREE.Vector3(1, 0, 0);

  /* ---------------- 材质升级器（彻底去塑料平滑感） ---------------- */
  function enhanceMaterial(mesh, floorName) {
    const srcMat = mesh.material;
    if (!srcMat) return;
    const tex = getProceduralTextures();
    const mName = (srcMat.name || '').trim();
    const isArray = Array.isArray(srcMat);
    const list = isArray ? srcMat : [srcMat];

    const upgraded = list.map(m => {
      const name = (m.name || '').trim();
      let nm;

      if (name === 'Glazing') {
        ensureMetricBoxUVs(mesh, 7.2);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0xb6d3ec,
          map: tex.glazingMap,
          emissive: new THREE.Color(0xffe4b8),
          emissiveMap: tex.glazingEmissive,
          emissiveIntensity: 0.62,
          roughness: 0.15,
          metalness: 0.32,
          transparent: true,
          opacity: 0.88,
          envMapIntensity: 1.32
        });
      } else if (name === 'Mullion') {
        ensureMetricBoxUVs(mesh, 2.4);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0x262e39,
          map: tex.mullionMap,
          bumpMap: tex.mullionBump,
          bumpScale: 0.06,
          roughness: 0.34,
          metalness: 0.76,
          envMapIntensity: 1.05
        });
      } else if (name === 'Aluminium') {
        ensureMetricBoxUVs(mesh, 2.8);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0x677483,
          map: tex.mullionMap,
          bumpMap: tex.mullionBump,
          bumpScale: 0.04,
          roughness: 0.32,
          metalness: 0.72,
          envMapIntensity: 1.0
        });
      } else if (name === 'Limestone') {
        ensureMetricBoxUVs(mesh, 3.6);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0xc9c6bc,
          map: tex.limestone.map,
          bumpMap: tex.limestone.bump,
          bumpScale: 0.12,
          roughness: 0.78,
          metalness: 0.04,
          envMapIntensity: 0.55
        });
      } else if (name === 'Porcelain') {
        ensureMetricBoxUVs(mesh, 3.2);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0xd9dde2,
          map: tex.porcelain.map,
          bumpMap: tex.porcelain.bump,
          bumpScale: 0.08,
          roughness: 0.58,
          metalness: 0.06,
          envMapIntensity: 0.65
        });
      } else if (name === 'Spandrel') {
        ensureMetricBoxUVs(mesh, 4.0);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0x1b2b3d,
          map: tex.mullionMap,
          roughness: 0.38,
          metalness: 0.45,
          envMapIntensity: 0.85
        });
      } else if (name === 'PV') {
        ensureMetricBoxUVs(mesh, 3.3);
        nm = new THREE.MeshPhysicalMaterial({
          name,
          color: 0x8fb5dc,
          map: tex.pvMap,
          roughness: 0.24,
          metalness: 0.16,
          clearcoat: 0.42,
          clearcoatRoughness: 0.14,
          envMapIntensity: 1.1
        });
      } else if (name === 'Roof') {
        ensureMetricBoxUVs(mesh, 6.0);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: 0xb6c1cc,
          map: tex.roofMap,
          bumpMap: tex.roofMap,
          bumpScale: 0.07,
          roughness: 0.82,
          metalness: 0.04,
          envMapIntensity: 0.55
        });
      } else if (name === 'Paving' || name === 'Terrazzo') {
        ensureMetricBoxUVs(mesh, 4.5);
        nm = new THREE.MeshStandardMaterial({
          name,
          color: name === 'Terrazzo' ? 0x9aa4ae : 0x6f7a88,
          map: tex.paving.map,
          bumpMap: tex.paving.bump,
          bumpScale: 0.08,
          roughness: 0.82,
          metalness: 0.05,
          envMapIntensity: 0.45
        });
      } else {
        // 其余室内与景观材质：克隆独立实例以支持每层独立透明/高亮
        nm = m.clone();
        nm.envMapIntensity = 0.65;
      }

      nm.userData.__baseOpacity = nm.opacity ?? 1;
      nm.userData.__baseTransparent = !!nm.transparent;
      nm.userData.__baseEmissive = nm.emissive ? nm.emissive.clone() : new THREE.Color(0x000000);
      nm.userData.__baseEmissiveIntensity = nm.emissiveIntensity ?? 1;
      if (floorName) {
        if (!state.floorMats[floorName]) state.floorMats[floorName] = new Set();
        state.floorMats[floorName].add(nm);
      }
      return nm;
    });

    mesh.material = isArray ? upgraded : upgraded[0];

    // 仅对主体楼板、屋顶、入口结构生成克制建筑折边线（大幅减少 Draw Calls 且消除转动时密集铝挺摩尔纹）
    if (
      mesh.geometry &&
      (mName === 'Limestone' || mName === 'Porcelain' || mName === 'Roof') &&
      /^(ROOF|ENTRANCE|FLOOR_PLATE_)/.test(mesh.name || mesh.parent?.name || '')
    ) {
      try {
        const edges = new THREE.EdgesGeometry(mesh.geometry, 32);
        const line = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0x0c1826, transparent: true, opacity: 0.22, depthWrite: false })
        );
        line.userData.isHelper = true;
        mesh.add(line);
      } catch (_) {}
    }
  }

  /* ---------------- 挂载深圳河套学院真实建筑构件 ---------------- */
  function attachSLAIArchitecturalProps(root) {
    const tex = getProceduralTextures();
    root.updateMatrixWorld(true);

    const addAtWorld = (parent, obj, wx, wy, wz) => {
      const local = parent.worldToLocal(new THREE.Vector3(wx, wy, wz));
      obj.position.copy(local);
      parent.add(obj);
    };

    const siteBase = root.getObjectByName('SITE_BASE') || root;
    const entranceNode = root.getObjectByName('ENTRANCE') || state.floors['FLOOR_01'] || root;
    const roofNode = root.getObjectByName('ROOF') || state.floors['FLOOR_06'] || root;

    /* 1) 南广场白花岗岩 SLAI 标志墙（实测 X -26.5..-14.5, Z 55.6，位于入口雨棚左侧） */
    const monument = new THREE.Group();
    monument.name = 'SLAI_MONUMENT_WALL';
    const graniteMat = new THREE.MeshStandardMaterial({
      color: 0xe6eaee,
      map: tex.granite.map,
      bumpMap: tex.granite.bump,
      bumpScale: 0.08,
      roughness: 0.62,
      metalness: 0.05
    });
    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x2a333e, roughness: 0.72, metalness: 0.15 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.24, 0.92), plinthMat);
    plinth.position.y = 0.12;
    plinth.castShadow = true; plinth.receiveShadow = true;
    monument.add(plinth);

    const wall = new THREE.Mesh(new THREE.BoxGeometry(12.6, 2.25, 0.52), graniteMat);
    wall.position.y = 1.36;
    wall.castShadow = true; wall.receiveShadow = true;
    monument.add(wall);

    // 使用官网真实彩色校徽组合标（白花岗岩底上显示洋红丝带+深墨书法字）
    const logoLoader = new THREE.TextureLoader();
    logoLoader.load('assets/img/slai_logo_color.png', (logoTex) => {
      logoTex.colorSpace = THREE.SRGBColorSpace;
      logoTex.anisotropy = 8;
      const plaque = new THREE.Mesh(
        new THREE.PlaneGeometry(10.8, 1.72),
        new THREE.MeshStandardMaterial({ map: logoTex, transparent: true, roughness: 0.42, metalness: 0.08 })
      );
      plaque.position.set(0, 1.36, 0.275);
      monument.add(plaque);
    });

    // 标志墙底部洗墙暖光条
    const uplightBar = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.06, 0.14),
      new THREE.MeshBasicMaterial({ color: 0xffdfad })
    );
    uplightBar.position.set(0, 0.26, 0.42);
    monument.add(uplightBar);
    addAtWorld(siteBase, monument, -20.5, 0, 55.6);

    /* 2) 入口洋红/酒红玻璃理念门楣（覆盖原 Z=54.86 旧字形） */
    const friezeMat = new THREE.MeshPhysicalMaterial({
      map: createFriezeTexture(),
      roughness: 0.24,
      metalness: 0.12,
      clearcoat: 0.52,
      clearcoatRoughness: 0.12,
      emissive: new THREE.Color(0x521036),
      emissiveIntensity: 0.35
    });
    const frieze = new THREE.Mesh(new THREE.BoxGeometry(23.8, 1.28, 0.12), friezeMat);
    frieze.name = 'SLAI_ENTRANCE_FRIEZE';
    addAtWorld(entranceNode, frieze, 0, 4.82, 54.92);

    // 入口雨棚下方暖色线性灯带
    const canopyStrip = new THREE.Mesh(
      new THREE.BoxGeometry(21.6, 0.08, 0.18),
      new THREE.MeshBasicMaterial({ color: 0xffe4b5 })
    );
    addAtWorld(entranceNode, canopyStrip, 0, 4.10, 52.0);

    /* 3) 屋顶南立面“深圳河套学院 SLAI”标识牌（高于 Y=30.93 女儿墙） */
    const roofSignGroup = new THREE.Group();
    roofSignGroup.name = 'SLAI_ROOF_SIGN';
    const signBox = new THREE.Mesh(
      new THREE.BoxGeometry(24.0, 1.95, 0.22),
      [
        new THREE.MeshStandardMaterial({ color: 0x1d2836, roughness: 0.4, metalness: 0.6 }),
        new THREE.MeshStandardMaterial({ color: 0x1d2836, roughness: 0.4, metalness: 0.6 }),
        new THREE.MeshStandardMaterial({ color: 0x1d2836, roughness: 0.4, metalness: 0.6 }),
        new THREE.MeshStandardMaterial({ color: 0x1d2836, roughness: 0.4, metalness: 0.6 }),
        new THREE.MeshStandardMaterial({
          map: createRoofSignTexture(),
          emissive: new THREE.Color(0xffffff),
          emissiveMap: createRoofSignTexture(),
          emissiveIntensity: 0.36,
          roughness: 0.32,
          metalness: 0.15
        }),
        new THREE.MeshStandardMaterial({ color: 0x15202e, roughness: 0.6, metalness: 0.4 })
      ]
    );
    signBox.position.y = 1.95;
    roofSignGroup.add(signBox);
    const strutMat = new THREE.MeshStandardMaterial({ color: 0x2a3644, roughness: 0.45, metalness: 0.7 });
    [-9.5, -3.2, 3.2, 9.5].forEach(sx => {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.15, 0.22), strutMat);
      strut.position.set(sx, 0.55, -0.05);
      roofSignGroup.add(strut);
    });
    addAtWorld(roofNode, roofSignGroup, 0, 30.16, 47.65);

    /* 4) 实拍航拍还原：屋顶环绕式 SLAI 洋红塑胶跑道 + 东侧蓝色屋顶运动场（篮球场+网球场） */
    const roofAmenities = new THREE.Group();
    roofAmenities.name = 'SLAI_ROOF_AMENITIES';
    const trackMat = new THREE.MeshStandardMaterial({
      color: 0xc92a6d,
      emissive: new THREE.Color(0x4b0d28),
      emissiveIntensity: 0.25,
      roughness: 0.72,
      metalness: 0.05
    });
    const laneMat = new THREE.MeshBasicMaterial({ color: 0xf4dbe8, transparent: true, opacity: 0.75 });
    const tw = 3.2;
    const addTrackSeg = (cx, cz, sx, sz) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.08, sz), trackMat);
      m.position.set(cx, 0.05, cz);
      m.receiveShadow = true;
      roofAmenities.add(m);
    };
    // 屋顶外环洋红跑道（X ±74.5, Z ±44.5，紧贴女儿墙内侧）
    addTrackSeg(0, 44.5, 152.2, tw);
    addTrackSeg(0, -44.5, 152.2, tw);
    addTrackSeg(-74.5, 0, tw, 85.8);
    addTrackSeg(74.5, 0, tw, 85.8);
    // 跑道白色分道线
    const lanePts = [
      new THREE.Vector3(-74.5, 0.11, -44.5), new THREE.Vector3(74.5, 0.11, -44.5),
      new THREE.Vector3(74.5, 0.11, 44.5), new THREE.Vector3(-74.5, 0.11, 44.5),
      new THREE.Vector3(-74.5, 0.11, -44.5)
    ];
    roofAmenities.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(lanePts), laneMat));

    // 东侧屋顶蓝色运动场（精确避开东侧机电房 Z∈[-6,8] 与南北光伏阵列 Z∈±[26,34]）
    const court1 = new THREE.Mesh(
      new THREE.PlaneGeometry(23.5, 13.0),
      new THREE.MeshStandardMaterial({
        map: createCourtTexture(true),
        emissive: new THREE.Color(0x165a9c),
        emissiveIntensity: 0.34,
        roughness: 0.52,
        metalness: 0.08
      })
    );
    court1.rotation.x = -Math.PI / 2;
    court1.position.set(55.5, 0.09, 16.5);
    roofAmenities.add(court1);

    const court2 = new THREE.Mesh(
      new THREE.PlaneGeometry(23.5, 13.0),
      new THREE.MeshStandardMaterial({
        map: createCourtTexture(false),
        emissive: new THREE.Color(0x165a9c),
        emissiveIntensity: 0.32,
        roughness: 0.52,
        metalness: 0.08
      })
    );
    court2.rotation.x = -Math.PI / 2;
    court2.position.set(55.5, 0.09, -16.5);
    roofAmenities.add(court2);

    // 球场低矮护栏框架
    const fenceMat = new THREE.LineBasicMaterial({ color: 0x89c7f8, transparent: true, opacity: 0.48 });
    const addCourtFence = (cx, cz, w, d, h = 2.5) => {
      const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d));
      const f = new THREE.LineSegments(box, fenceMat);
      f.position.set(cx, h * 0.5 + 0.08, cz);
      roofAmenities.add(f);
    };
    addCourtFence(55.5, 16.5, 24.0, 13.4, 2.6);
    addCourtFence(55.5, -16.5, 24.0, 13.4, 2.4);
    addAtWorld(roofNode, roofAmenities, 0, 30.18, 0);

    /* 5) 实拍航拍还原：中央庭院北内立面两条竖幅洋红 SLAI 精神条幅 */
    const bannerGroup = new THREE.Group();
    bannerGroup.name = 'SLAI_COURTYARD_BANNERS';
    const b1 = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 15.2),
      new THREE.MeshStandardMaterial({
        map: createCourtyardBannerTexture(['创', '新', '·', '砺', '行']),
        emissive: new THREE.Color(0x4a0c28),
        emissiveIntensity: 0.35,
        roughness: 0.45
      })
    );
    b1.position.set(-14.5, 16.5, -13.45);
    const b2 = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 15.2),
      new THREE.MeshStandardMaterial({
        map: createCourtyardBannerTexture(['敢', '为', '·', '领', '航']),
        emissive: new THREE.Color(0x4a0c28),
        emissiveIntensity: 0.35,
        roughness: 0.45
      })
    );
    b2.position.set(14.5, 16.5, -13.45);
    bannerGroup.add(b1, b2);
    addAtWorld(siteBase, bannerGroup, 0, 0, 0);

    /* 6) 中央“回”字形生态庭院氛围路径灯 */
    const courtyardLights = new THREE.Group();
    courtyardLights.name = 'SLAI_COURTYARD_LIGHTS';
    const bollardGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.65, 8);
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x263240, roughness: 0.5, metalness: 0.6 });
    const lampGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.16, 8);
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe0a3 });
    for (const sx of [-28, -14, 0, 14, 28]) {
      for (const sz of [-12.2, 12.2]) {
        const b = new THREE.Mesh(bollardGeo, bollardMat);
        b.position.set(sx, 0.32, sz);
        const l = new THREE.Mesh(lampGeo, lampMat);
        l.position.set(sx, 0.56, sz);
        courtyardLights.add(b, l);
      }
    }
    courtyardLights.traverse(o => { o.userData.isHelper = true; });
    addAtWorld(siteBase, courtyardLights, 0, 0, 0);
  }

  /* ---------------- 挂载异常/预警房间脉冲体 + 巡检路线 + 实时移动机器人 ---------------- */
  function attachOperationalLayers(root) {
    // 房间异常/预警脉冲体块（挂在各自楼层内，随拆解同步升降）
    const beacons = [
      { id: 'F03-R02', floor: 'FLOOR_03', cx: -28.0, cz: 34.45, w: 30.2, d: 25.0, h: 4.1, color: 0xef6978 },
      { id: 'F04-R01', floor: 'FLOOR_04', cx: -60.0, cz: 34.45, w: 30.2, d: 25.0, h: 4.1, color: 0xe9b75b }
    ];
    beacons.forEach(b => {
      const fNode = state.floors[b.floor];
      if (!fNode) return;
      const boxGeo = new THREE.BoxGeometry(b.w, b.h, b.d);
      const boxMat = new THREE.MeshBasicMaterial({
        color: b.color,
        transparent: true,
        opacity: 0.24,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(boxGeo, boxMat);
      mesh.position.set(b.cx, 2.25, b.cz);
      mesh.userData.isHelper = true;
      mesh.userData.beaconColor = b.color;

      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(boxGeo),
        new THREE.LineBasicMaterial({ color: b.color, transparent: true, opacity: 0.9 })
      );
      wire.userData.isHelper = true;
      mesh.add(wire);
      fNode.add(mesh);
      state.roomBeacons[b.id] = mesh;
    });

    // F3 和 F4 走廊 3D 巡检路线 + 实时移动的 3D 机器人
    const f3 = state.floors['FLOOR_03'];
    const f4 = state.floors['FLOOR_04'];
    if (f3) {
      const p3 = buildCorridorPath(0.55, true);
      f3.add(p3.group);
      routeGroups.push(p3.group);

      const r1 = createRobotMesh(0x48c78e);
      f3.add(r1);
      const anchor1 = new THREE.Object3D();
      anchor1.position.set(0, 2.9, 0);
      r1.add(anchor1);
      robotRunners.push({ id: 'R-01', mesh: r1, path: p3, dist: 6, speed: 4.8, floor: 'FLOOR_03' });
      state.anchors.push({ id: 'R-01', kind: 'robot', floor: 'FLOOR_03', label: 'R-01 · F3夜巡中', obj: anchor1 });

      // 夜间多事件：黑夜场景下沿 F3 室内巡检走廊分布的 3 处异常逗留/复核目标（全部对应真实室内场景）
      const nightDefs = [
        {
          key: 'night_ev_1',
          id: 'NIGHT-EV1',
          title: 'F03-R02 实验室深夜人员逗留',
          desc: '23:18 实验室门禁已闭锁，室内工位监测到人员夜间滞留，启动双光复核',
          floor: 'FLOOR_03',
          zoneId: 'F03-R02',
          cameraId: 'C12-F3-R02',
          sourceId: 'campus_lab_tour',
          profile: 'indoor_rgbd',
          simTime: '2026-11-27 23:18:10',
          x: -23.0,
          z: 20.6,
          triggerDist: 14.5,
          color: 0xef5366
        },
        {
          key: 'night_ev_2',
          id: 'NIGHT-EV2',
          title: 'F03 东侧走廊暗光复核',
          desc: '23:24 东侧教学走廊低照度区域启动 16-bit 室内 RGB-D 深度感知复核',
          floor: 'FLOOR_03',
          zoneId: 'F03-R02',
          cameraId: 'C08-F3-走廊',
          sourceId: 'sensor_rgbd_sun_16bit',
          profile: 'indoor_rgbd',
          simTime: '2026-11-27 23:24:00',
          x: 34.8,
          z: 14.8,
          triggerDist: 75.0,
          color: 0xf5a642
        },
        {
          key: 'night_ev_3',
          id: 'NIGHT-EV3',
          title: 'F03 北区科研工位夜间复核',
          desc: '23:35 北侧开放科研工位夜间照明未关，启动 TUM 16-bit 室内 RGB-D 复核',
          floor: 'FLOOR_03',
          zoneId: 'F03-R02',
          cameraId: 'C18-F4-实验区',
          sourceId: 'sensor_rgbd_tum_16bit',
          profile: 'indoor_rgbd',
          simTime: '2026-11-27 23:35:00',
          x: 6.0,
          z: -20.2,
          triggerDist: 140.0,
          color: 0xff6b81
        }
      ];
      nightDefs.forEach(ev => {
        const person = createLoiterPersonMesh(ev.color);
        person.position.set(ev.x, 0.55, ev.z);
        person.visible = false;
        f3.add(person);
        const pAnchor = new THREE.Object3D();
        pAnchor.position.set(0, 2.55, 0);
        person.add(pAnchor);
        state.anchors.push({
          id: ev.id,
          kind: 'night_ev',
          eventKey: ev.key,
          floor: 'FLOOR_03',
          label: `夜间异常 · ${ev.title.slice(0, 11)}`,
          tone: 'abnormal',
          obj: pAnchor
        });
        nightEventItems.push({ ...ev, mesh: person, lastFiredAt: -999 });
      });
    }
    if (f4) {
      const p4 = buildCorridorPath(0.55, false);
      f4.add(p4.group);
      routeGroups.push(p4.group);

      const r2 = createRobotMesh(0x6cb8f0);
      f4.add(r2);
      const anchor2 = new THREE.Object3D();
      anchor2.position.set(0, 2.9, 0);
      r2.add(anchor2);
      robotRunners.push({ id: 'R-02', mesh: r2, path: p4, dist: 112, speed: 4.4, floor: 'FLOOR_04' });
      state.anchors.push({ id: 'R-02', kind: 'robot', floor: 'FLOOR_04', label: 'R-02 · F4例行巡检', obj: anchor2 });
    }

    // 关键房间、摄像头与巡检人员 3D 锚点（挂到对应楼层节点，自动随拆解移动）
    const addFloorAnchor = (floorKey, x, y, z, meta) => {
      const fNode = state.floors[floorKey];
      if (!fNode) return;
      const obj = new THREE.Object3D();
      obj.position.set(x, y, z);
      fNode.add(obj);
      state.anchors.push({ ...meta, floor: floorKey, obj });
    };

    // 重点房间浮标（高度分层错开，避免与走廊机器人浮标重叠）
    addFloorAnchor('FLOOR_03', -60.0, 5.6, 34.45, { id: 'F03-R01', kind: 'room', label: '智慧教室', tone: 'clear' });
    addFloorAnchor('FLOOR_03', -28.0, 6.8, 34.45, { id: 'F03-R02', kind: 'room', label: '教学实验室 · 异常', tone: 'abnormal' });
    addFloorAnchor('FLOOR_03', 28.0, 5.6, 34.45,  { id: 'F03-R03', kind: 'room', label: '研讨室', tone: 'clear' });
    addFloorAnchor('FLOOR_04', -60.0, 6.4, 34.45, { id: 'F04-R01', kind: 'room', label: '具身智能实验室 · 预警', tone: 'warning' });

    // 4 路在屏摄像头 3D 锚点
    addFloorAnchor('FLOOR_01', 0.0, 4.6, 44.0,     { id: 'C01-F1-大厅', kind: 'cam', label: 'C01 · F1大厅', tone: 'clear' });
    addFloorAnchor('FLOOR_03', 36.0, 4.2, 16.5,    { id: 'C08-F3-走廊', kind: 'cam', label: 'C08 · F3走廊', tone: 'clear' });
    addFloorAnchor('FLOOR_03', -20.0, 4.3, 25.0,   { id: 'C12-F3-R02', kind: 'cam', label: 'C12 · F3异常', tone: 'abnormal' });
    addFloorAnchor('FLOOR_04', -42.0, 4.2, 24.0,   { id: 'C18-F4-实验区', kind: 'cam', label: 'C18 · F4实验区', tone: 'clear' });

    // 3 名在线巡检人员 3D 锚点
    addFloorAnchor('FLOOR_04', 28.0, 3.0, 17.5,    { id: 'G-01', kind: 'guard', label: '张明 · F4', tone: 'clear' });
    addFloorAnchor('FLOOR_03', -16.0, 3.0, 17.5,   { id: 'G-02', kind: 'guard', label: '李娜 · F3', tone: 'clear' });
    addFloorAnchor('FLOOR_05', 14.0, 3.0, -17.5,   { id: 'G-03', kind: 'guard', label: '王宇 · F5', tone: 'clear' });
  }

  /* ---------------- 加载 GLB 模型（保留 Y=0 地坪，不抬高模型） ---------------- */
  const loader = new GLTFLoader();
  const ready = new Promise((resolve, reject) => {
    loader.load('assets/hetau_teaching_building.glb', gltf => {
      const root = gltf.scene;
      // 先识别各楼层节点
      root.traverse(o => {
        if (FLOOR_KEYS.includes(o.name)) {
          state.floors[o.name] = o;
          state.floorIndex[o.name] = FLOOR_KEYS.indexOf(o.name);
          state.originalPos.set(o, o.position.clone());
          state.floorTargetY.set(o, o.position.y);
          const outline = createFloorOutline(0x6cb8f0);
          outline.visible = false;
          o.add(outline);
          state.floorOutline[o.name] = outline;
        }
        if (/^ROOM_/.test(o.name)) {
          const rid = o.name.replace('ROOM_', '').replace(/_/g, '-');
          state.roomNodes[rid] = o;
        }
      });

      // 升级全部网格材质 + 自动补米制 UV
      root.traverse(o => {
        if (!o.isMesh || o.userData.isHelper) return;
        state.meshes++;
        const g = o.geometry;
        if (g && g.index) state.tris += g.index.count / 3;
        else if (g && g.attributes.position) state.tris += g.attributes.position.count / 3;

        o.castShadow = true;
        o.receiveShadow = true;

        // 归属楼层
        let p = o, fName = null;
        while (p) {
          if (FLOOR_KEYS.includes(p.name)) { fName = p.name; break; }
          p = p.parent;
        }
        enhanceMaterial(o, fName);
      });

      // 挂载深圳河套学院真实建筑构件与业务动态图层
      attachSLAIArchitecturalProps(root);
      attachOperationalLayers(root);

      scene.add(root);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      state.root = root;
      state.size = size;
      state.loaded = true;

      applyLayerVisibility();
      applyFloorVisuals();
      frame(true);
      renderer.shadowMap.needsUpdate = true;
      resolve({ tris: Math.round(state.tris), meshes: state.meshes, size });
    }, undefined, err => reject(err));
  });

  /* ---------------- 楼层目标高度、剖切透明度与高亮 ---------------- */
  function applyFloorVisuals() {
    if (!state.loaded) return;
    const selIdx = state.floorIndex[state.selected] ?? 3;

    FLOOR_KEYS.forEach(name => {
      const obj = state.floors[name];
      if (!obj) return;
      const idx = state.floorIndex[name];
      const base = state.originalPos.get(obj);
      const isSelected = name === state.selected;
      const isAbove = idx > selIdx;

      // 计算目标 Y（F01 为基准，向上展开，B1 向下微降）
      let offsetY = 0;
      if (state.explode) {
        offsetY = idx === 0 ? -3.6 : (idx - 1) * 6.4;
      } else if (state.slice && isAbove) {
        offsetY = 10.0 + (idx - selIdx) * 2.2;
      }
      state.floorTargetY.set(obj, base.y + offsetY);

      // 轮廓光框
      const ol = state.floorOutline[name];
      if (ol) {
        ol.visible = isSelected;
        const col = name === 'FLOOR_03' ? 0xef6978 : name === 'FLOOR_04' ? 0xe9b75b : 0x6cb8f0;
        ol.traverse(l => { if (l.material) l.material.color.setHex(col); });
      }

      // 剖切聚焦模式：干净隐藏选中层之上楼层的线框/招牌/屋顶运动场，仅保留极轻建筑体块轮廓
      const hideAboveExtras = state.slice && isAbove;
      obj.traverse(child => {
        if (child.name === 'SLAI_ROOF_SIGN' || child.name === 'SLAI_ROOF_AMENITIES') child.visible = !hideAboveExtras;
        if (child.isLineSegments && child.userData?.isHelper && !child.parent?.userData?.beaconColor) {
          child.visible = !hideAboveExtras;
        }
      });

      const mats = state.floorMats[name];
      if (mats) {
        mats.forEach(m => {
          if (hideAboveExtras) {
            m.transparent = true;
            m.opacity = 0.05;
            m.depthWrite = false;
            if (m.emissive) {
              m.emissive.setHex(0x000000);
              m.emissiveIntensity = 0;
            }
          } else {
            m.transparent = m.userData.__baseTransparent;
            m.opacity = m.userData.__baseOpacity;
            m.depthWrite = !m.userData.__baseTransparent;
            if (m.emissive) {
              if (isSelected && m.name !== 'Glazing') {
                m.emissive.setHex(0x163858);
                m.emissiveIntensity = 0.55;
              } else {
                m.emissive.copy(m.userData.__baseEmissive);
                m.emissiveIntensity = m.userData.__baseEmissiveIntensity;
              }
            }
          }
        });
      }
    });
  }

  function applyLayerVisibility() {
    routeGroups.forEach(g => { g.visible = !!state.layers.route; });
    robotRunners.forEach(r => { r.mesh.visible = !!state.layers.robots; });
  }

  function setSelected(floorName, silent = false) {
    if (!FLOOR_KEYS.includes(floorName)) return;
    state.selected = floorName;
    applyFloorVisuals();
    if (!silent && callbacks.onSelect) callbacks.onSelect(floorName);
  }

  function setExplode(on) {
    state.explode = !!on;
    applyFloorVisuals();
    frame(false);
  }

  function setSlice(on) {
    state.slice = !!on;
    applyFloorVisuals();
  }

  function setLayers(patch = {}) {
    Object.assign(state.layers, patch);
    applyLayerVisibility();
  }

  /* ---------------- 黑夜巡检模式 & 浅色/深色主题照明 & 小车跟随视角 ---------------- */
  function _applyLighting() {
    if (state.nightMode) {
      scene.fog.color.setHex(0x020611);
      scene.fog.density = 0.0021;
      groundMat.color.setHex(0x040914);
      grid.material.opacity = 0.22;
      hemi.color.setHex(0x28436e);
      hemi.groundColor.setHex(0x040810);
      hemi.intensity = 0.28;
      key.color.setHex(0x82aee6);
      key.intensity = 0.42;
      rim.color.setHex(0x2c5690);
      rim.intensity = 0.45;
      entranceLight.intensity = 3.0;
      courtyardLight.intensity = 3.4;
      renderer.toneMappingExposure = 0.88;
    } else if (state.theme === 'light') {
      scene.fog.color.setHex(0xe2ebf5);
      scene.fog.density = 0.00085;
      groundMat.color.setHex(0xdde7f3);
      grid.material.opacity = 0.16;
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xd5e1ef);
      hemi.intensity = 1.42;
      key.color.setHex(0xfff9f0);
      key.intensity = 2.85;
      rim.color.setHex(0xa8cef5);
      rim.intensity = 0.85;
      entranceLight.intensity = 1.1;
      courtyardLight.intensity = 1.4;
      renderer.toneMappingExposure = 1.12;
    } else {
      scene.fog.color.setHex(0x091524);
      scene.fog.density = 0.00115;
      groundMat.color.setHex(0x0b1625);
      grid.material.opacity = 0.38;
      hemi.color.setHex(0xd9ecff);
      hemi.groundColor.setHex(0x162436);
      hemi.intensity = 1.05;
      key.color.setHex(0xfff6ea);
      key.intensity = 2.55;
      rim.color.setHex(0x7eb8ec);
      rim.intensity = 0.95;
      entranceLight.intensity = 1.6;
      courtyardLight.intensity = 2.1;
      renderer.toneMappingExposure = 1.06;
    }
  }

  function setTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    _applyLighting();
    Object.values(state.floorMats).forEach(matSet => {
      matSet.forEach(m => {
        if (m.name === 'Glazing' && m.emissive && !state.nightMode) {
          m.userData.__baseEmissiveIntensity = state.theme === 'light' ? 0.26 : 0.62;
          if (!state.slice) m.emissiveIntensity = m.userData.__baseEmissiveIntensity;
        }
      });
    });
  }

  function setNightMode(on) {
    state.nightMode = !!on;
    _applyLighting();
    // 夜间强化玻璃幕墙室内透光，凸显黑夜楼宇质感
    Object.values(state.floorMats).forEach(matSet => {
      matSet.forEach(m => {
        if (m.name === 'Glazing' && m.emissive) {
          m.userData.__baseEmissiveIntensity = state.nightMode ? 1.18 : (state.theme === 'light' ? 0.26 : 0.62);
          if (!state.slice) m.emissiveIntensity = m.userData.__baseEmissiveIntensity;
        }
      });
    });
    // 开关机器人车载探照灯与夜间逗留目标
    robotRunners.forEach(r => {
      const lit = state.nightMode || state.followRobot === r.id;
      if (r.mesh.userData.beamCone) r.mesh.userData.beamCone.visible = lit;
      if (r.mesh.userData.spotLight) r.mesh.userData.spotLight.intensity = lit ? 9.5 : 0;
    });
    nightEventItems.forEach(ev => {
      ev.mesh.visible = state.nightMode || !!state.followRobot;
    });
    renderer.shadowMap.needsUpdate = true;
    return state.nightMode;
  }

  function setFollowRobot(robotId = 'R-01', viewMode = 'chase') {
    if (!robotId) {
      state.followRobot = null;
      controls.enabled = true;
      controls.minDistance = 42;
      robotRunners.forEach(r => {
        if (!state.nightMode) {
          if (r.mesh.userData.beamCone) r.mesh.userData.beamCone.visible = false;
          if (r.mesh.userData.spotLight) r.mesh.userData.spotLight.intensity = 0;
        }
      });
      if (!state.nightMode) {
        nightEventItems.forEach(ev => { ev.mesh.visible = false; });
      }
      frame(false);
      return null;
    }
    state.followRobot = robotId;
    state.followView = viewMode === 'fpv' ? 'fpv' : 'chase';
    state.explode = false;
    state.selected = robotId === 'R-02' ? 'FLOOR_04' : 'FLOOR_03';
    state.slice = true;
    state.layers.robots = true;
    state.layers.route = true;
    cameraTargetAnim = null;
    controls.minDistance = 4;
    applyLayerVisibility();
    applyFloorVisuals();
    robotRunners.forEach(r => {
      const lit = state.nightMode || r.id === robotId;
      if (r.mesh.userData.beamCone) r.mesh.userData.beamCone.visible = lit;
      if (r.mesh.userData.spotLight) r.mesh.userData.spotLight.intensity = lit ? 9.5 : 0;
    });
    nightEventItems.forEach(ev => { ev.mesh.visible = true; });
    return { robotId: state.followRobot, viewMode: state.followView };
  }

  function setPatrolPaused(paused) {
    state.patrolPaused = !!paused;
    if (!state.patrolPaused) encounterHoldSec = 0;
    return state.patrolPaused;
  }

  function jumpRobotToEvent(eventKey) {
    const ev = nightEventItems.find(x => x.key === eventKey);
    const r1 = robotRunners.find(r => r.id === 'R-01');
    if (!ev || !r1) return null;
    if (!state.nightMode) setNightMode(true);
    r1.dist = Math.max(0, ev.triggerDist - 3.5);
    const { pos, dir } = r1.path.sampleAt(r1.dist);
    r1.mesh.position.copy(pos);
    r1.mesh.rotation.y = Math.atan2(dir.x, dir.z);
    smoothedDir.copy(dir);
    ev.lastFiredAt = -999;
    activeEncounterKey = ev.key;
    encounterHoldSec = 3.2;
    if (callbacks.onRobotEncounter) {
      callbacks.onRobotEncounter({
        key: ev.key,
        id: ev.id,
        title: ev.title,
        desc: ev.desc,
        floor: 'F3',
        zoneId: ev.zoneId,
        cameraId: ev.cameraId,
        sourceId: ev.sourceId,
        profile: ev.profile,
        simTime: ev.simTime,
        manual: true
      });
    }
    return ev;
  }

  function getNightEvents() {
    return nightEventItems.map(({ mesh, lastFiredAt, ...rest }) => rest);
  }

  /* ---------------- 相机平滑取景 / 缩放 / 正北复位 / 房间聚焦 ---------------- */
  function animateCameraTo(pos, target) {
    cameraTargetAnim = {
      pos: pos.clone(),
      target: target.clone(),
      t: 0
    };
  }

  function frame(instant = false) {
    // 首页窄视口左侧有 128px 楼层栏，目标略向左偏使建筑视觉居中于右侧开阔视域；全屏时正中
    const isNarrow = cssW < 950;
    const center = new THREE.Vector3(isNarrow ? -16 : 0, state.explode ? 24 : 13.5, 4);
    const dist = state.explode ? (isNarrow ? 252 : 230) : (isNarrow ? 204 : 182);
    // 最佳建筑南偏东四分之三俯视角：清晰展现入口白花岗岩标志墙、洋红门楣、玻璃幕墙与中央“回”字形中庭
    const pos = new THREE.Vector3(center.x + dist * 0.48, center.y + dist * 0.45, center.z + dist * 0.79);
    if (instant) {
      camera.position.copy(pos);
      controls.target.copy(center);
      controls.update();
      cameraTargetAnim = null;
    } else {
      animateCameraTo(pos, center);
    }
  }

  function orientNorth() {
    const dist = camera.position.distanceTo(controls.target);
    const polar = Math.max(0.45, Math.min(1.15, controls.getPolarAngle()));
    const target = controls.target.clone();
    const pos = new THREE.Vector3(
      target.x,
      target.y + dist * Math.cos(polar),
      target.z + dist * Math.sin(polar)
    );
    animateCameraTo(pos, target);
  }

  function zoomBy(factor) {
    const offset = camera.position.clone().sub(controls.target);
    const len = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    offset.setLength(len);
    animateCameraTo(controls.target.clone().add(offset), controls.target);
  }

  function focusRoom(roomId) {
    const node = state.roomNodes[roomId];
    if (!node) return;
    const fName = 'FLOOR_' + roomId.slice(1, 3);
    if (FLOOR_KEYS.includes(fName)) {
      state.selected = fName;
      state.slice = true;
      applyFloorVisuals();
    }
    scene.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    node.getWorldPosition(wp);
    const pos = wp.clone().add(new THREE.Vector3(38, 42, 54));
    animateCameraTo(pos, wp);
  }

  /* ---------------- 3D 点击拾取（区分拖拽与点击，过滤幽灵层与辅助线） ---------------- */
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downXY = null;

  renderer.domElement.addEventListener('pointerdown', e => {
    downXY = [e.clientX, e.clientY];
    cameraTargetAnim = null;
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!downXY) return;
    const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]);
    downXY = null;
    if (moved > 5 || !state.root) return;

    const r = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(pointer, camera);
    const hits = ray.intersectObjects(state.root.children, true);
    const valid = hits.find(h => {
      if (h.object.userData?.isHelper) return false;
      const mat = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      if (mat && mat.opacity < 0.15) return false;
      return true;
    });
    if (!valid) return;

    let node = valid.object, room = null, floor = null;
    while (node) {
      if (!room && /^ROOM_/.test(node.name)) room = node;
      if (!floor && FLOOR_KEYS.includes(node.name)) floor = node;
      node = node.parent;
    }
    if (floor) setSelected(floor.name);
    if (callbacks.onPick) {
      callbacks.onPick({ room: room ? room.name : null, floor: floor ? floor.name : null });
    }
  });

  /* ---------------- 自适应缩放与跨容器迁移 ---------------- */
  let cssW = 1, cssH = 1;
  const resize = () => {
    if (!hostEl) return;
    cssW = hostEl.clientWidth || 1;
    cssH = hostEl.clientHeight || 1;
    renderer.setSize(cssW, cssH, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = cssW / cssH;
    camera.updateProjectionMatrix();
  };
  let ro = new ResizeObserver(resize);
  ro.observe(hostEl);
  resize();

  function attach(newContainer, newCallbacks = null) {
    if (!newContainer) return;
    ro.disconnect();
    hostEl = newContainer;
    hostEl.appendChild(renderer.domElement);
    if (newCallbacks) Object.assign(callbacks, newCallbacks);
    ro = new ResizeObserver(resize);
    ro.observe(hostEl);
    resize();
  }

  /* ---------------- 主渲染循环（按需阴影更新 + 60/120fps 丝滑阻尼 + GPU 合成浮标） ---------------- */
  let raf = 0, alive = true;
  let lastAzimuth = NaN;
  const clock = new THREE.Clock();
  const tmpVec = new THREE.Vector3();

  // 双击视口平滑复位视角
  renderer.domElement.addEventListener('dblclick', () => frame(false));

  const tick = () => {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    if (!state.active) return;

    // 1. 楼层平滑缓动升降（仅楼层位移时刷新静态阴影贴图，静止旋转全程零阴影重算）
    let floorsMoving = false;
    if (state.loaded) {
      FLOOR_KEYS.forEach(name => {
        const obj = state.floors[name];
        if (!obj) return;
        const targetY = state.floorTargetY.get(obj);
        if (targetY !== undefined && Math.abs(obj.position.y - targetY) > 0.008) {
          obj.position.y = THREE.MathUtils.lerp(obj.position.y, targetY, 1 - Math.exp(-9.0 * dt));
          floorsMoving = true;
        } else if (targetY !== undefined && obj.position.y !== targetY) {
          obj.position.y = targetY;
          floorsMoving = true;
        }
      });
      if (floorsMoving) renderer.shadowMap.needsUpdate = true;

      // 2. 异常与预警房间脉冲呼吸
      Object.entries(state.roomBeacons).forEach(([rid, mesh]) => {
        const speed = rid === 'F03-R02' ? 3.2 : 2.1;
        mesh.material.opacity = 0.14 + (0.5 + 0.5 * Math.sin(t * speed)) * 0.22;
      });

      // 2b. 夜间逗留目标脉冲动画
      nightEventItems.forEach((ev, idx) => {
        if (!ev.mesh.visible) return;
        const pr = ev.mesh.userData.pulseRing;
        if (pr) {
          const s = 0.85 + 0.45 * (0.5 + 0.5 * Math.sin(t * 4.2 + idx * 1.3));
          pr.scale.set(s, s, 1);
          pr.material.opacity = 0.35 + 0.45 * (0.5 + 0.5 * Math.cos(t * 4.2 + idx * 1.3));
        }
      });

      // 3. 走廊 3D 巡检机器人实时巡航 & 夜间事件遭遇检测
      if (encounterHoldSec > 0) encounterHoldSec = Math.max(0, encounterHoldSec - dt);
      robotRunners.forEach(r => {
        if (!r.mesh.visible) return;
        const isHeld = r.id === 'R-01' && (state.patrolPaused || encounterHoldSec > 0);
        if (!isHeld) {
          r.dist = (r.dist + r.speed * dt) % r.path.total;
        }
        const { pos, dir } = r.path.sampleAt(r.dist);
        r.mesh.position.copy(pos);
        r.mesh.rotation.y = Math.atan2(dir.x, dir.z);

        // 遭遇夜间异常时 R-01 顶部雷达环闪烁告警红光
        if (r.id === 'R-01' && r.mesh.userData.ringMat) {
          if (encounterHoldSec > 0 && activeEncounterKey) {
            const flash = Math.sin(t * 14) > 0 ? 0xff3b5c : 0xffc857;
            r.mesh.userData.ringMat.color.setHex(flash);
          } else {
            r.mesh.userData.ringMat.color.setHex(r.mesh.userData.baseColor);
          }
        }

        // 检测 R-01 巡检接近夜间逗留目标点
        if (r.id === 'R-01' && (state.nightMode || state.followRobot === 'R-01') && !state.patrolPaused) {
          for (const ev of nightEventItems) {
            const dToEv = Math.hypot(pos.x - ev.x, pos.z - ev.z);
            if (dToEv < 9.2 && (t - ev.lastFiredAt) > 18.0) {
              ev.lastFiredAt = t;
              activeEncounterKey = ev.key;
              encounterHoldSec = 4.2;
              if (callbacks.onRobotEncounter) {
                callbacks.onRobotEncounter({
                  key: ev.key,
                  id: ev.id,
                  title: ev.title,
                  desc: ev.desc,
                  floor: 'F3',
                  zoneId: ev.zoneId,
                  cameraId: ev.cameraId,
                  sourceId: ev.sourceId,
                  profile: ev.profile,
                  simTime: ev.simTime,
                  manual: false
                });
              }
              break;
            }
          }
        }
      });

      // 3b. 小车跟随相机（支持第三人称追尾 chase 与 车载第一视角 fpv）
      if (state.followRobot) {
        const targetRunner = robotRunners.find(r => r.id === state.followRobot);
        if (targetRunner) {
          const { dir } = targetRunner.path.sampleAt(targetRunner.dist);
          const worldPos = new THREE.Vector3();
          targetRunner.mesh.getWorldPosition(worldPos);
          smoothedDir.lerp(dir, 1 - Math.exp(-4.5 * dt)).normalize();

          if (state.followView === 'fpv') {
            followCamPos.copy(worldPos)
              .addScaledVector(smoothedDir, 0.85)
              .add(new THREE.Vector3(0, 2.35, 0));
            followLookAt.copy(worldPos)
              .addScaledVector(smoothedDir, 18.0)
              .add(new THREE.Vector3(0, 1.55, 0));
          } else {
            followCamPos.copy(worldPos)
              .addScaledVector(smoothedDir, -14.5)
              .add(new THREE.Vector3(0, 8.8, 0));
            followLookAt.copy(worldPos)
              .addScaledVector(smoothedDir, 10.5)
              .add(new THREE.Vector3(0, 1.6, 0));
          }
          const camLerp = 1 - Math.exp(-6.2 * dt);
          camera.position.lerp(followCamPos, camLerp);
          controls.target.lerp(followLookAt, camLerp);
        }
      }
    }

    // 4. 相机平滑过渡
    if (cameraTargetAnim) {
      const k = 1 - Math.exp(-8.5 * dt);
      camera.position.lerp(cameraTargetAnim.pos, k);
      controls.target.lerp(cameraTargetAnim.target, k);
      if (camera.position.distanceTo(cameraTargetAnim.pos) < 0.22 && controls.target.distanceTo(cameraTargetAnim.target) < 0.22) {
        cameraTargetAnim = null;
      }
    }

    controls.update();
    renderer.render(scene, camera);

    // 5. 仅方位角变化时同步罗盘（避免无意义 DOM 写入）
    if (callbacks.onCompass) {
      const az = controls.getAzimuthalAngle();
      if (Number.isNaN(lastAzimuth) || Math.abs(az - lastAzimuth) > 0.002) {
        lastAzimuth = az;
        callbacks.onCompass(az);
      }
    }

    // 6. 世界坐标实时投影到 HTML 浮标层
    if (state.loaded && callbacks.onProject) {
      scene.updateMatrixWorld(false);
      const projected = state.anchors.map(a => {
        const showByLayer =
          a.kind === 'room' ? (a.floor === state.selected || a.tone === 'abnormal') :
          a.kind === 'night_ev' ? (state.nightMode || !!state.followRobot) :
          a.kind === 'cam' ? state.layers.cameras :
          a.kind === 'robot' ? state.layers.robots :
          a.kind === 'guard' ? state.layers.guards : false;

        if (!showByLayer) return { ...a, visible: false, x: 0, y: 0 };
        a.obj.getWorldPosition(tmpVec);
        tmpVec.project(camera);
        const inside = Math.abs(tmpVec.x) <= 0.96 && Math.abs(tmpVec.y) <= 0.94 && tmpVec.z >= -1 && tmpVec.z <= 1;
        return {
          ...a,
          visible: inside,
          x: (tmpVec.x + 1) * cssW * 0.5,
          y: (1 - tmpVec.y) * cssH * 0.5
        };
      });
      callbacks.onProject(projected);
    }
  };
  tick();

  return {
    ready,
    state,
    attach,
    setActive(on) { state.active = !!on; },
    setSelected,
    setExplode,
    setSlice,
    setLayers,
    setNightMode,
    setTheme,
    setFollowRobot,
    setPatrolPaused,
    jumpRobotToEvent,
    getNightEvents,
    zoomBy,
    orientNorth,
    focusRoom,
    resetCamera() { frame(false); },
    setAutoRotate(on) { controls.autoRotate = !!on; controls.autoRotateSpeed = 0.75; },
    frame,
    setCallbacks(cb) { Object.assign(callbacks, cb); },
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
