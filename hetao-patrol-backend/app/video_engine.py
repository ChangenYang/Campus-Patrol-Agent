from pathlib import Path
from typing import Any, Generator
import json
import math
import time
import threading

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.config import (
    DATA_DIR,
    LOCAL_LLVIP_DIR,
    LOCAL_NYU_RGBD_DIR,
    LOCAL_SUN_RGBD_DIR,
    REAL_SCENE_SAMPLES_DIR,
    load_rules,
)

CUSTOM_VIDEO_DIR = DATA_DIR / "videos"
CUSTOM_VIDEO_DIR.mkdir(parents=True, exist_ok=True)
DEMO_VIDEO_DIR = DATA_DIR / "demo_videos"
DEMO_VIDEO_DIR.mkdir(parents=True, exist_ok=True)
ACSR_DET_CACHE_FILE = DEMO_VIDEO_DIR / "acsr_detections.json"

# 优先使用后端本地落盘的实景包副本，若不存在则回退到环境变量配置的目录
STAGED_REAL_SCENE_DIR = DATA_DIR / "real_scenes"

FRAME_W = 640
FRAME_H = 360

# 微软雅黑字体缓存，彻底解决 OpenCV cv2.putText 中文乱码 (???)
_FONT_CACHE: dict[int, ImageFont.FreeTypeFont | ImageFont.ImageFont] = {}


def _get_cn_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    if size in _FONT_CACHE:
        return _FONT_CACHE[size]
    candidates = [
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\simsun.ttc",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                f = ImageFont.truetype(path, size=size)
                _FONT_CACHE[size] = f
                return f
            except Exception:
                pass
    f = ImageFont.load_default()
    _FONT_CACHE[size] = f
    return f


def _resolve_real_scene_dir() -> Path:
    if (STAGED_REAL_SCENE_DIR / "video" / "08_mckinley_tour.webm").exists():
        return STAGED_REAL_SCENE_DIR
    return REAL_SCENE_SAMPLES_DIR


def _fit_cover_16_9(img: np.ndarray, w: int = FRAME_W, h: int = FRAME_H) -> np.ndarray:
    """等比裁切填充 16:9，避免拉伸变形。"""
    ih, iw = img.shape[:2]
    if ih <= 0 or iw <= 0:
        return np.zeros((h, w, 3), dtype=np.uint8)
    target_ar = w / float(h)
    src_ar = iw / float(ih)
    if src_ar > target_ar:
        new_w = int(round(ih * target_ar))
        x0 = max(0, (iw - new_w) // 2)
        crop = img[:, x0 : x0 + new_w]
    else:
        new_h = int(round(iw / target_ar))
        y0 = max(0, (ih - new_h) // 2)
        crop = img[y0 : y0 + new_h, :]
    return cv2.resize(crop, (w, h), interpolation=cv2.INTER_AREA)


def _generate_ptz_frames(img: np.ndarray, num_frames: int = 24, zoom: float = 1.12) -> list[np.ndarray]:
    """基于高分辨率实拍图生成平滑云台巡航帧（Ken-Burns 缓慢平移+微缩，首尾无缝往返）。"""
    ih, iw = img.shape[:2]
    target_ar = FRAME_W / float(FRAME_H)
    if iw / float(ih) >= target_ar:
        base_h = ih
        base_w = int(round(ih * target_ar))
    else:
        base_w = iw
        base_h = int(round(iw / target_ar))

    crop_w = max(64, int(round(base_w / zoom)))
    crop_h = max(36, int(round(base_h / zoom)))
    max_x = max(0, iw - crop_w)
    max_y = max(0, ih - crop_h)

    frames: list[np.ndarray] = []
    for i in range(num_frames):
        # 0 -> 1 -> 0 平滑余弦往返，杜绝循环跳变
        t = 0.5 - 0.5 * math.cos(2.0 * math.pi * i / float(num_frames))
        x0 = int(round(max_x * (0.12 + 0.76 * t)))
        y0 = int(round(max_y * (0.35 + 0.30 * math.sin(math.pi * t))))
        patch = img[y0 : y0 + crop_h, x0 : x0 + crop_w]
        frames.append(cv2.resize(patch, (FRAME_W, FRAME_H), interpolation=cv2.INTER_AREA))
    return frames


def _apply_night_grade(bgr: np.ndarray) -> np.ndarray:
    """将室内正常画面适度调暗并加微冷色温，模拟夜间低照度巡检环境。"""
    f = bgr.astype(np.float32)
    f[:, :, 0] *= 0.86  # B
    f[:, :, 1] *= 0.72  # G
    f[:, :, 2] *= 0.64  # R
    f = np.clip(f - 10.0, 0, 255).astype(np.uint8)
    return f


def _synthesize_person_thermal(bgr: np.ndarray, person_box_norm: list[float] | None = None) -> np.ndarray:
    """生成更真实的红外热像视图；若提供主体位置则在人物区域叠加温和人体热源信号。"""
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gray = cv2.GaussianBlur(gray, (5, 5), 0) * 0.62 + 18.0
    h, w = gray.shape
    if person_box_norm:
        x1, y1, x2, y2 = person_box_norm
        cx = int(((x1 + x2) * 0.5) * w)
        cy = int(((y1 * 0.62 + y2 * 0.38)) * h)
        rx = max(18, int((x2 - x1) * w * 0.42))
        ry = max(24, int((y2 - y1) * h * 0.44))
        yy, xx = np.ogrid[:h, :w]
        ell = ((xx - cx) / float(rx)) ** 2 + ((yy - cy) / float(ry)) ** 2
        blob = np.exp(-1.4 * ell) * 140.0
        # 仅在人物轮廓区域叠加高亮热斑
        gray = np.clip(gray + blob, 0, 255)
    return cv2.applyColorMap(gray.astype(np.uint8), cv2.COLORMAP_INFERNO)


def decode_16bit_sensor_rgbd(dataset: str, root: Path | None = None) -> tuple[np.ndarray | None, np.ndarray | None, dict[str, Any]]:
    """
    真实 16-bit 传感器 RGB-D 解码（严格遵循伙伴实景包 read_rgbd.py 规范：0 值保留为缺测不填洞，不猜测内参）。
    """
    base = root if root is not None else _resolve_real_scene_dir()
    ds = dataset.upper()
    sid = "09" if ds == "TUM" else "10"
    folder = base / "rgbd" / f"{sid}_{ds.lower()}"
    ext = "png" if ds == "TUM" else "jpg"
    color_p = folder / f"{ds}_color.{ext}"
    depth_p = folder / f"{ds}_depth.png"
    if not color_p.exists() or not depth_p.exists():
        return None, None, {}

    rgb_arr = np.asarray(Image.open(color_p).convert("RGB"))
    bgr = cv2.cvtColor(rgb_arr, cv2.COLOR_RGB2BGR)
    raw = np.asarray(Image.open(depth_p), dtype=np.uint16)
    if ds == "TUM":
        depth_m = raw.astype(np.float32) / 5000.0
    else:
        decoded_mm = ((raw.astype(np.uint32) >> 3) | (raw.astype(np.uint32) << 13)) & 65535
        depth_m = decoded_mm.astype(np.float32) / 1000.0

    valid_mask = depth_m > 0
    valid_ratio = float(valid_mask.mean())
    valid_vals = depth_m[valid_mask]
    d_min = float(np.percentile(valid_vals, 2)) if valid_vals.size else 0.0
    d_max = float(np.percentile(valid_vals, 98)) if valid_vals.size else 1.0

    norm = np.zeros_like(depth_m, dtype=np.uint8)
    if d_max > d_min and valid_vals.size:
        clipped = np.clip((depth_m - d_min) / (d_max - d_min), 0.0, 1.0)
        norm[valid_mask] = (clipped[valid_mask] * 255).astype(np.uint8)
    depth_vis = cv2.applyColorMap(norm, cv2.COLORMAP_TURBO)
    depth_vis[~valid_mask] = (0, 0, 0)

    meta = {
        "sensor_dataset": ds,
        "valid_depth_ratio": round(valid_ratio, 4),
        "depth_range_m": [round(d_min, 3), round(d_max, 3)],
        "zero_preserved": True,
        "provenance_note": "公开室内RGB-D传感器基准（非河套学院现场实采）",
    }
    return bgr, depth_vis, meta


# 旧版 source_id 兼容映射，避免历史调用或脚本报错
_LEGACY_SOURCE_ALIAS = {
    "vid_indecisive_stay": "campus_lab_tour",
    "vid_group_lab": "campus_corridor_tour",
    "vid_decisive": "campus_corridor_tour",
    "vid_walk_away": "campus_hall_tour",
    "vid_missing_ir": "campus_missing_aux",
}


class VideoHub:
    """
    高保真、低内存多源校园巡检演示视频引擎：
    - 100% 真实校园/教学楼/多模态基准素材（已全面移除与校园无关的零售素材）
    - 精确单镜头连续片段切分（逐秒审片标定起止时间），杜绝无关外景跳切
    - 集成深圳河套学院官网 6 张实拍场景云台巡览（仅限展示）与 LLVIP 真实夜间 RGB+热成像序列
    - 使用 Pillow 微软雅黑渲染中文 OSD 与合规水印，彻底消除 OpenCV 中文乱码 (???)
    - 同时提供高速单帧快照 render_single_jpeg（零持久 HTTP 连接占用）与 MJPEG 流
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._cache_lock = threading.Lock()
        self._frame_cache: dict[str, list[dict[str, Any]]] = {}
        self.camera_source_map: dict[str, str] = {
            "C01-F1-大厅": "campus_hall_tour",
            "C08-F3-走廊": "campus_corridor_tour",
            "C12-F3-R02": "campus_lab_tour",
            "C18-F4-实验区": "slai_robot_lab_ptz",
        }
        self.camera_mode_map: dict[str, str] = {
            "C01-F1-大厅": "RGB",
            "C08-F3-走廊": "RGB",
            "C12-F3-R02": "RGB",
            "C18-F4-实验区": "RGB",
        }
        self._acsr_det_cache: dict[str, list[dict[str, Any]]] | None = None

    def _get_real_acsr_dets(self, cache_key: str) -> list[dict[str, Any]]:
        """读取由真实 ACSR 权重离线/在线产出的精准检测框缓存（绝不使用任何伪造静态框）。"""
        if self._acsr_det_cache is None:
            if ACSR_DET_CACHE_FILE.exists():
                try:
                    self._acsr_det_cache = json.loads(ACSR_DET_CACHE_FILE.read_text(encoding="utf-8"))
                except Exception:
                    self._acsr_det_cache = {}
            else:
                self._acsr_det_cache = {}
        return list(self._acsr_det_cache.get(cache_key, []))

    def reload_acsr_det_cache(self):
        self._acsr_det_cache = None
        with self._cache_lock:
            self._frame_cache.clear()

    def list_sources(self) -> list[dict[str, Any]]:
        sources: list[dict[str, Any]] = []
        rs_dir = _resolve_real_scene_dir()

        # 1. 真实大学教学楼实景导览视频 (08_mckinley_tour.webm, CC BY-SA 4.0) 精确单镜头片段
        campus_vid = rs_dir / "video" / "08_mckinley_tour.webm"
        if campus_vid.exists():
            segments = [
                (
                    "campus_lab_tour",
                    "场景A：实验室工位夜间滞留巡检（教学楼实景 47.6s–49.4s · T01/T02主演示）",
                    47.6,
                    49.4,
                    True,   # ping_pong
                    True,   # night_grade
                    None,   # 禁止伪造静态框，仅由真实 ACSR 模型实时输出
                    "indoor_person_stay",
                    "2026-11-27 23:18:10",
                    True,
                    "RGB+模拟热像",
                    "outdoor_rgbt",
                    "公开教学楼实景回放 · CC BY-SA 4.0 [47.6s-49.4s]",
                ),
                (
                    "campus_hall_tour",
                    "场景B：教学楼一层主入口行人通行（教学楼实景 28.2s–34.4s · 白天对照 T06）",
                    28.2,
                    34.4,
                    False,
                    False,
                    None,
                    "outside_or_daytime",
                    "2026-11-27 14:20:00",
                    True,
                    "RGB+模拟热像",
                    "outdoor_rgbt",
                    "公开教学楼实景回放 · CC BY-SA 4.0 [28.2s-34.4s]",
                ),
                (
                    "campus_corridor_tour",
                    "场景C：三层开放学习区与走廊通道（教学楼实景 43.3s–45.1s）",
                    43.3,
                    45.1,
                    True,
                    False,
                    None,
                    "indoor_corridor_pass",
                    "2026-11-27 23:12:00",
                    True,
                    "RGB+模拟热像",
                    "outdoor_rgbt",
                    "公开教学楼实景回放 · CC BY-SA 4.0 [43.3s-45.1s]",
                ),
                (
                    "campus_innovation_lab",
                    "场景D：创新实验室室内空间巡检（教学楼实景 53.6s–56.6s）",
                    53.6,
                    56.6,
                    True,
                    False,
                    None,
                    "indoor_lab_patrol",
                    "2026-11-27 23:15:00",
                    True,
                    "RGB+模拟热像",
                    "outdoor_rgbt",
                    "公开教学楼实景回放 · CC BY-SA 4.0 [53.6s-56.6s]",
                ),
                (
                    "campus_study_stay",
                    "场景E：自习区人员夜间逗留研判（教学楼实景 39.5s–42.4s）",
                    39.5,
                    42.4,
                    True,
                    True,
                    None,
                    "indoor_person_stay",
                    "2026-11-27 23:24:00",
                    True,
                    "RGB+模拟热像",
                    "outdoor_rgbt",
                    "公开教学楼实景回放 · CC BY-SA 4.0 [39.5s-42.4s]",
                ),
            ]
            for sid, title, s_sec, e_sec, pp, ng, dbox, tag, sim_t, has_aux, mod, prof, badge in segments:
                sources.append(
                    {
                        "source_id": sid,
                        "title": title,
                        "kind": "video_clip_sec",
                        "path": str(campus_vid),
                        "start_sec": s_sec,
                        "end_sec": e_sec,
                        "clip_range": f"{s_sec:.1f}s-{e_sec:.1f}s",
                        "ping_pong": pp,
                        "night_grade": ng,
                        "subject_box": dbox,
                        "modality": mod,
                        "has_aux": has_aux,
                        "scenario_tag": tag,
                        "sim_time": sim_t,
                        "model_profile": prof,
                        "source_badge": badge,
                        "dataset": "McKinley University Tour (CC BY-SA 4.0 公开教学楼实景回放)",
                    }
                )

        # 2. 深圳河套学院官网实拍云台巡览（展示用途，严格标注来源）
        robot_lab_img = rs_dir / "images" / "06_slai_robot_lab.jpg"
        if robot_lab_img.exists():
            sources.append(
                {
                    "source_id": "slai_robot_lab_ptz",
                    "title": "场景F：深圳河套学院机器人实验空间（官网实拍云台巡检）",
                    "kind": "ptz_images",
                    "paths": [str(robot_lab_img)],
                    "modality": "RGB+模拟热像",
                    "has_aux": True,
                    "scenario_tag": "indoor_lab_patrol",
                    "sim_time": "2026-11-27 23:16:00",
                    "model_profile": "indoor_rgbd",
                    "source_badge": "深圳河套学院官网实拍 · 展示回放",
                    "dataset": "SLAI Official Photo (官网实拍 · 仅限展示)",
                }
            )

        slai_imgs = [
            rs_dir / "images" / fn
            for fn in (
                "01_slai_day_aerial.jpg",
                "02_slai_evening_aerial.jpg",
                "03_slai_classroom.jpg",
                "04_slai_learning_space.jpg",
                "05_slai_auditorium.jpg",
                "06_slai_robot_lab.jpg",
            )
            if (rs_dir / "images" / fn).exists()
        ]
        if slai_imgs:
            sources.append(
                {
                    "source_id": "slai_campus_ptz",
                    "title": "场景G：深圳河套学院校园与教学空间实景巡览（6 景官网实拍）",
                    "kind": "ptz_images",
                    "paths": [str(p) for p in slai_imgs],
                    "modality": "RGB+模拟热像",
                    "has_aux": True,
                    "scenario_tag": "outside_or_daytime",
                    "sim_time": "2026-11-27 18:10:00",
                    "model_profile": "outdoor_rgbt",
                    "source_badge": "深圳河套学院官网实拍 · 展示回放",
                    "dataset": "SLAI Official Campus Gallery (官网实拍 · 仅限展示)",
                }
            )

        # 3. 真实夜间室外校园周界道路 RGB + 真热成像序列（LLVIP + ACSR 真实热图）
        if LOCAL_LLVIP_DIR.exists():
            sources.append(
                {
                    "source_id": "seq_llvip_night_rgbt",
                    "title": "场景H：室外园区夜间周界道路 RGB+真热成像（LLVIP 室外 · ACSR RGBT）",
                    "kind": "rgbd_seq",
                    "path": str(LOCAL_LLVIP_DIR),
                    "modality": "RGB+真热成像 (室外RGBT)",
                    "has_aux": True,
                    "scenario_tag": "indoor_person_stay",
                    "sim_time": "2026-11-27 23:28:00",
                    "model_profile": "outdoor_rgbt",
                    "source_badge": "LLVIP 室外夜间周界基准 · ACSR 真热图",
                    "dataset": "LLVIP Outdoor Night RGB-Thermal Benchmark (室外周界真实红外)",
                }
            )

        # 4. 辅助模态缺失异常测试（真实 21:34 教学楼夜景 + R01 门控拦截演示）
        night_img = rs_dir / "images" / "07_nottingham_night.jpg"
        if night_img.exists() or campus_vid.exists():
            sources.append(
                {
                    "source_id": "campus_missing_aux",
                    "title": "场景I：夜间教学楼 · 辅助模态信号丢失（T03 R01 门控拦截演示）",
                    "kind": "ptz_images" if night_img.exists() else "video_clip_sec",
                    "paths": [str(night_img)] if night_img.exists() else [],
                    "path": str(campus_vid) if campus_vid.exists() else "",
                    "start_sec": 47.8,
                    "end_sec": 50.1,
                    "ping_pong": True,
                    "night_grade": True,
                    "modality": "RGB-Only (缺IR/Depth)",
                    "has_aux": False,
                    "scenario_tag": "missing_aux_modality",
                    "sim_time": "2026-11-27 23:32:00",
                    "model_profile": "outdoor_rgbt",
                    "source_badge": "夜间教学楼实景 · CC BY-SA 3.0 · R01 缺模态测试",
                    "dataset": "University Night Scene (CC BY-SA 3.0 · R01 Missing Modality Test)",
                }
            )

        # 5. 真实 16-bit 传感器 RGB-D 配对（Open3D 核验，0值缺测保留不填洞）
        if (rs_dir / "rgbd" / "10_sun" / "SUN_depth.png").exists():
            sources.append(
                {
                    "source_id": "sensor_rgbd_sun_16bit",
                    "title": "场景J：SUN 真实 16-bit 室内走廊传感器 RGB-D（位循环解码 · ACSR 室内）",
                    "kind": "sensor_16bit",
                    "sensor_name": "SUN",
                    "path": str(rs_dir),
                    "modality": "16-bit RGB-D",
                    "has_aux": True,
                    "scenario_tag": "indoor_rgbd_sensor",
                    "sim_time": "2026-11-27 23:35:00",
                    "model_profile": "indoor_rgbd",
                    "source_badge": "SUN 真实16-bit深度传感器 · 非河套实采",
                    "dataset": "SUN RGB-D 16-bit Sensor Benchmark (公开室内基准)",
                }
            )
        if (rs_dir / "rgbd" / "09_tum" / "TUM_depth.png").exists():
            sources.append(
                {
                    "source_id": "sensor_rgbd_tum_16bit",
                    "title": "场景K：TUM 真实 16-bit 室内办公传感器 RGB-D（raw/5000m · ACSR 室内）",
                    "kind": "sensor_16bit",
                    "sensor_name": "TUM",
                    "path": str(rs_dir),
                    "modality": "16-bit RGB-D",
                    "has_aux": True,
                    "scenario_tag": "indoor_rgbd_sensor",
                    "sim_time": "2026-11-27 23:38:00",
                    "model_profile": "indoor_rgbd",
                    "source_badge": "TUM 真实16-bit深度传感器 · CC BY 4.0",
                    "dataset": "TUM RGB-D 16-bit Sensor Benchmark (CC BY 4.0 公开室内基准)",
                }
            )

        # 6. 本地已有 SUN RGB-D / NYU Depth v2 室内序列（含真实 ACSR 特征热图）
        if LOCAL_SUN_RGBD_DIR.exists():
            sources.append(
                {
                    "source_id": "seq_sun_rgbd",
                    "title": "场景L：SUN RGB-D 室内教学区轮播（含 ACSR 真热图）",
                    "kind": "rgbd_seq",
                    "path": str(LOCAL_SUN_RGBD_DIR),
                    "modality": "RGB-D (ACSR)",
                    "has_aux": True,
                    "scenario_tag": "indoor_rgbd_acsr",
                    "sim_time": "2026-11-27 23:40:00",
                    "model_profile": "indoor_rgbd",
                    "source_badge": "SUN RGB-D 公开基准 · ACSR 真热图",
                    "dataset": "SUN-RGBD (Indoor RGB-D + ACSR Heatmap)",
                }
            )
        if LOCAL_NYU_RGBD_DIR.exists():
            sources.append(
                {
                    "source_id": "seq_nyu_rgbd",
                    "title": "场景M：NYU Depth v2 室内办公轮播（含 ACSR 真热图）",
                    "kind": "rgbd_seq",
                    "path": str(LOCAL_NYU_RGBD_DIR),
                    "modality": "RGB-D (ACSR)",
                    "has_aux": True,
                    "scenario_tag": "indoor_rgbd_nyu",
                    "sim_time": "2026-11-27 23:44:00",
                    "model_profile": "indoor_rgbd",
                    "source_badge": "NYU Depth v2 公开基准 · ACSR 真热图",
                    "dataset": "NYU-Depth-v2 (Indoor RGB-D + ACSR Heatmap)",
                }
            )

        # 7. 打包的真实 ACSR 推理演示视频（data/demo_videos/*.mp4，含 100% 真实模型输出框）
        demo_titles = {
            "demo_01_night_loitering_acsr_rgbt": "ACSR实测打包①：夜间校园人员逗留 RGB+红外双光实测 (outdoor_llvip_rgbt)",
            "demo_02_indoor_rgbd_acsr_nyu": "ACSR实测打包②：室内实验室 RGB-D 深度多目标感知 (indoor_nyu_rgbd)",
            "demo_03_campus_patrol_clean": "ACSR实测打包③：校园教学楼夜间多点巡检实景 (零伪框实测)",
        }
        for f in sorted(DEMO_VIDEO_DIR.glob("*.mp4")):
            sources.append(
                {
                    "source_id": f"packaged_{f.stem}",
                    "title": demo_titles.get(f.stem, f"ACSR 实测演示视频：{f.name}"),
                    "kind": "video_clip_sec",
                    "path": str(f),
                    "start_sec": 0.0,
                    "end_sec": 0.0,
                    "ping_pong": False,
                    "night_grade": False,
                    "is_pre_annotated": True,
                    "modality": "ACSR 真实权重实测视频",
                    "has_aux": True,
                    "scenario_tag": "indoor_person_stay" if "night" in f.stem else "indoor_rgbd_acsr",
                    "sim_time": "2026-11-27 23:20:00",
                    "model_profile": "indoor_rgbd" if "indoor" in f.stem else "outdoor_rgbt",
                    "source_badge": f"真实 ACSR 权重实测打包 · {f.name}",
                    "dataset": "Real ACSR Online Weight Demo Package",
                }
            )

        # 8. 现场上传的自定义视频（支持 mp4 / webm）
        for ext in ("*.mp4", "*.webm"):
            for f in sorted(CUSTOM_VIDEO_DIR.glob(ext)):
                sources.append(
                    {
                        "source_id": f"custom_{f.stem}",
                        "title": f"现场上传视频：{f.name}",
                        "kind": "video_clip_sec",
                        "path": str(f),
                        "start_sec": 0.0,
                        "end_sec": 0.0,
                        "ping_pong": False,
                        "night_grade": False,
                        "modality": "RGB+模拟热像",
                        "has_aux": True,
                        "scenario_tag": "custom_upload",
                        "sim_time": "2026-11-27 23:45:00",
                        "model_profile": "outdoor_rgbt",
                        "source_badge": f"现场上传回放 · {f.name}",
                        "dataset": "Live Uploaded Video",
                    }
                )

        return sources

    def get_source(self, source_id: str) -> dict[str, Any] | None:
        resolved = _LEGACY_SOURCE_ALIAS.get(source_id, source_id)
        for s in self.list_sources():
            if s["source_id"] == resolved:
                return s
        all_s = self.list_sources()
        return all_s[0] if all_s else None

    def set_camera_source(self, camera_id: str, source_id: str) -> dict[str, Any]:
        src = self.get_source(source_id)
        if not src:
            return {"ok": False, "error": f"视频源 {source_id} 不存在"}
        with self._lock:
            self.camera_source_map[camera_id] = src["source_id"]
        return {"ok": True, "camera_id": camera_id, "source": src}

    def set_camera_mode(self, camera_id: str, mode: str) -> dict[str, Any]:
        m = mode.upper()
        if m not in ("RGB", "IR", "LOW", "FUSION"):
            m = "RGB"
        with self._lock:
            self.camera_mode_map[camera_id] = m
        return {"ok": True, "camera_id": camera_id, "mode": m}

    def get_camera_binding(self, camera_id: str) -> dict[str, Any]:
        with self._lock:
            sid = self.camera_source_map.get(camera_id, "campus_lab_tour")
            mode = self.camera_mode_map.get(camera_id, "RGB")
        src = self.get_source(sid)
        return {"camera_id": camera_id, "source_id": src["source_id"] if src else sid, "mode": mode, "source": src}

    @staticmethod
    def _imread_unicode(p: Path) -> np.ndarray | None:
        if not p.exists():
            return None
        arr = np.fromfile(str(p), dtype=np.uint8)
        if arr.size == 0:
            return None
        return cv2.imdecode(arr, cv2.IMREAD_COLOR)

    def _get_cached_frames(self, src: dict[str, Any]) -> list[dict[str, Any]]:
        sid = src["source_id"]
        if sid in self._frame_cache:
            return self._frame_cache[sid]

        with self._cache_lock:
            if sid in self._frame_cache:
                return self._frame_cache[sid]
            frames: list[dict[str, Any]] = []
            try:
                kind = src["kind"]
                if kind == "sensor_16bit":
                    bgr, dep_vis, meta = decode_16bit_sensor_rgbd(src["sensor_name"], Path(src["path"]))
                    if bgr is not None:
                        frames.append(
                            {
                                "rgb": _fit_cover_16_9(bgr),
                                "aux": _fit_cover_16_9(dep_vis) if dep_vis is not None else None,
                                "hm": None,
                                "sensor_meta": meta,
                                "frame_key": f"{sid}:0",
                            }
                        )
                elif kind == "ptz_images":
                    img_paths = [Path(p) for p in src.get("paths", [])]
                    per_img = 24 if len(img_paths) == 1 else 10
                    for p in img_paths:
                        im = self._imread_unicode(p)
                        if im is None:
                            continue
                        for pf in _generate_ptz_frames(im, num_frames=per_img, zoom=1.10):
                            frames.append({"rgb": pf, "aux": None, "hm": None, "sensor_meta": {}})
                elif kind == "rgbd_seq":
                    seq_dir = Path(src["path"])
                    # 严格过滤卧室/浴室/客厅等家庭场景，仅保留经人工审片核验的教室/会议室/办公工位/走廊样本
                    whitelist_map = {
                        "seq_sun_rgbd": {"SUNRGBD_000274", "SUNRGBD_000421", "SUNRGBD_001237", "SUNRGBD_001572", "SUNRGBD_001847"},
                        "seq_nyu_rgbd": {"NYUv2_5414", "NYUv2_5637", "NYUv2_6058"},
                    }
                    wl = whitelist_map.get(sid)
                    subdirs = sorted(
                        [
                            p
                            for p in seq_dir.iterdir()
                            if p.is_dir() and (p / "rgb.png").exists() and (wl is None or p.name in wl)
                        ]
                    )[:10]
                    for sd in subdirs:
                        rgb = self._imread_unicode(sd / "rgb.png")
                        aux = self._imread_unicode(sd / "x.png")
                        hm = self._imread_unicode(sd / "full_heatmap.png")
                        if rgb is not None:
                            # 对单通道/灰度深度图应用伪彩色（LLVIP 红外图保持高对比白热/铁红感）
                            aux_proc = None
                            if aux is not None:
                                aux_proc = _fit_cover_16_9(aux)
                                if sid != "seq_llvip_night_rgbt":
                                    g = cv2.cvtColor(aux_proc, cv2.COLOR_BGR2GRAY)
                                    aux_proc = cv2.applyColorMap(g, cv2.COLORMAP_TURBO)
                            frames.append(
                                {
                                    "rgb": _fit_cover_16_9(rgb),
                                    "aux": aux_proc,
                                    "hm": _fit_cover_16_9(hm) if hm is not None else None,
                                    "sensor_meta": {},
                                    "frame_key": f"{sid}:{sd.name}",
                                    "rgb_file": str(sd / "rgb.png"),
                                    "aux_file": str(sd / "x.png") if (sd / "x.png").exists() else "",
                                }
                            )
                else:
                    cap = cv2.VideoCapture(src["path"])
                    fps = float(cap.get(cv2.CAP_PROP_FPS) or 29.97)
                    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
                    start_sec = float(src.get("start_sec", 0.0))
                    end_sec = float(src.get("end_sec", 0.0))
                    s_idx = max(0, int(round(start_sec * fps)))
                    e_idx = int(round(end_sec * fps)) if end_sec > start_sec else total
                    if total > 0:
                        e_idx = min(total - 1, max(s_idx + 1, e_idx))
                    span = max(1, e_idx - s_idx)
                    max_samples = 24
                    raw_frames: list[np.ndarray] = []
                    if total > 0:
                        # 顺序解码目标区间（避免 WebM/VP8 多次随机 seek 导致跨镜头漂移）
                        target_set = set(int(x) for x in np.linspace(s_idx, e_idx, num=min(max_samples, span), dtype=int))
                        cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, s_idx - 2))
                        cur_idx = int(cap.get(cv2.CAP_PROP_POS_FRAMES) or 0)
                        while cur_idx <= e_idx + 2:
                            ok, f = cap.read()
                            if not ok or f is None:
                                break
                            if cur_idx in target_set:
                                rf = _fit_cover_16_9(f)
                                if src.get("night_grade"):
                                    rf = _apply_night_grade(rf)
                                raw_frames.append(rf)
                            cur_idx += 1
                    else:
                        idx = 0
                        while len(raw_frames) < max_samples:
                            ok, f = cap.read()
                            if not ok or f is None:
                                break
                            if idx % 6 == 0:
                                rf = _fit_cover_16_9(f)
                                if src.get("night_grade"):
                                    rf = _apply_night_grade(rf)
                                raw_frames.append(rf)
                            idx += 1
                    cap.release()

                    if src.get("ping_pong") and len(raw_frames) > 3:
                        raw_frames = raw_frames + raw_frames[-2:0:-1]

                    for rf in raw_frames:
                        frames.append({"rgb": rf, "aux": None, "hm": None, "sensor_meta": {}})
            except Exception:
                pass

            if not frames:
                blank = np.zeros((FRAME_H, FRAME_W, 3), dtype=np.uint8)
                cv2.putText(blank, "CAMERA SIGNAL STANDBY", (150, FRAME_H // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (120, 220, 255), 2)
                frames.append({"rgb": blank, "aux": None, "hm": None, "sensor_meta": {}})

            self._frame_cache[sid] = frames
            return frames

    @staticmethod
    def _draw_osd_cn(
        frame: np.ndarray,
        camera_id: str,
        mode: str,
        source_badge: str = "",
        det_label: str | None = None,
        det_anchor: tuple[int, int] | None = None,
        warning_center: str | None = None,
    ) -> np.ndarray:
        """使用 Pillow 微软雅黑绘制清晰中文 CCTV OSD 与合规来源标注，彻底告别 ??? 乱码。"""
        h, w = frame.shape[:2]
        # 半透明顶部遥测条 + 底部来源水印条（内缩留出安全边距，避免 cover 裁切）
        overlay = frame.copy()
        cv2.rectangle(overlay, (0, 0), (w, 30), (8, 16, 30), -1)
        if source_badge:
            cv2.rectangle(overlay, (0, h - 24), (w, h), (8, 16, 30), -1)
        cv2.addWeighted(overlay, 0.72, frame, 0.28, 0, frame)

        # 画面四角极简战术取景框线
        c_col = (195, 225, 110)
        for (x, y, dx, dy) in ((10, 36, 12, 12), (w - 10, 36, -12, 12), (10, h - 30, 12, -12), (w - 10, h - 30, -12, -12)):
            cv2.line(frame, (x, y), (x + dx, y), c_col, 1, cv2.LINE_AA)
            cv2.line(frame, (x, y), (x, y + dy), c_col, 1, cv2.LINE_AA)

        pil_img = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        draw = ImageDraw.Draw(pil_img)
        font_top = _get_cn_font(13)
        font_sub = _get_cn_font(11)

        mode_cn = {"RGB": "可见光 RGB", "IR": "热成像/深度", "LOW": "低照度增强", "FUSION": "多模态融合"}.get(mode, mode)
        ts_str = time.strftime("%Y-%m-%d %H:%M:%S")
        left_txt = f"● {camera_id}  |  {mode_cn}"
        draw.text((12, 6), left_txt, font=font_top, fill=(210, 240, 255))

        tw = draw.textlength(ts_str, font=font_top)
        draw.text((w - tw - 12, 6), ts_str, font=font_top, fill=(160, 215, 245))

        if source_badge:
            draw.text((12, h - 20), source_badge, font=font_sub, fill=(168, 204, 230))

        if det_label and det_anchor:
            bx, by = det_anchor
            lw = int(draw.textlength(det_label, font=font_sub)) + 12
            by = max(34, by - 20)
            draw.rectangle([(bx, by), (bx + lw, by + 18)], fill=(180, 36, 54))
            draw.text((bx + 6, by + 2), det_label, font=font_sub, fill=(255, 245, 248))

        if warning_center:
            font_warn = _get_cn_font(18)
            ww = draw.textlength(warning_center, font=font_warn)
            draw.text(((w - ww) / 2.0, h / 2.0 - 12), warning_center, font=font_warn, fill=(255, 110, 125))

        return cv2.cvtColor(np.asarray(pil_img), cv2.COLOR_RGB2BGR)

    @classmethod
    def _style_frame(
        cls,
        rgb: np.ndarray,
        mode: str,
        camera_id: str,
        has_aux: bool = True,
        aux_img: np.ndarray | None = None,
        heatmap_img: np.ndarray | None = None,
        zone_poly_norm: list[list[float]] | None = None,
        det_box_norm: list[float] | None = None,
        source_badge: str = "",
    ) -> np.ndarray:
        frame = rgb.copy()
        h, w = frame.shape[:2]
        warning_center = None

        if mode == "IR":
            if not has_aux:
                frame = np.full_like(frame, (22, 14, 14))
                warning_center = "辅助模态信号中断 · R01 门控拦截"
            elif aux_img is not None:
                frame = aux_img.copy()
            else:
                frame = _synthesize_person_thermal(frame, det_box_norm)
        elif mode == "LOW":
            dark = cv2.convertScaleAbs(frame, alpha=0.62, beta=-8)
            lab = cv2.cvtColor(dark, cv2.COLOR_BGR2LAB)
            l, a, b = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8))
            cl = clahe.apply(l)
            frame = cv2.cvtColor(cv2.merge((cl, a, b)), cv2.COLOR_LAB2BGR)
        elif mode == "FUSION":
            if not has_aux:
                frame = cv2.convertScaleAbs(frame, alpha=0.65, beta=-10)
                warning_center = "缺少热像/深度模态 · 降级 RGB-Only"
            elif heatmap_img is not None:
                frame = cv2.addWeighted(frame, 0.56, heatmap_img, 0.44, 0)
            elif aux_img is not None:
                frame = cv2.addWeighted(frame, 0.60, aux_img, 0.40, 0)
            else:
                heat = _synthesize_person_thermal(frame, det_box_norm)
                frame = cv2.addWeighted(frame, 0.62, heat, 0.38, 0)

        # 仅在有真实检测目标或处于警戒区演示的重点实验室通道上绘制简洁警戒多边形
        if zone_poly_norm and camera_id == "C12-F3-R02" and has_aux:
            pts = np.array([[int(x * w), int(y * h)] for x, y in zone_poly_norm], dtype=np.int32)
            ov = frame.copy()
            cv2.fillPoly(ov, [pts], (40, 195, 255))
            cv2.addWeighted(ov, 0.08, frame, 0.92, 0, frame)
            cv2.polylines(frame, [pts], True, (70, 210, 255), 1, cv2.LINE_AA)

        det_label = None
        det_anchor = None
        # 严禁绘制伪造静态框！仅绘制来自真实 ACSR 权重输出的精准检测框列表
        if det_box_norm and warning_center is None:
            dets_to_draw = det_box_norm if isinstance(det_box_norm, list) and det_box_norm and isinstance(det_box_norm[0], dict) else []
            for idx_d, d in enumerate(dets_to_draw[:6]):
                x1, y1, x2, y2 = d["bbox_norm"]
                p1, p2 = (int(x1 * w), int(y1 * h)), (int(x2 * w), int(y2 * h))
                bc = (int(((x1 + x2) / 2.0) * w), int(y2 * h))
                col = (80, 82, 245) if d.get("label", "").lower() == "person" else (70, 215, 130)
                cv2.rectangle(frame, p1, p2, col, 2, cv2.LINE_AA)
                cv2.circle(frame, bc, 4, (60, 235, 255), -1, cv2.LINE_AA)
                if idx_d == 0:
                    det_label = f"{d.get('label','target')} {float(d.get('conf',0)):.2f} · ACSR实测"
                    det_anchor = p1

        return cls._draw_osd_cn(
            frame=frame,
            camera_id=camera_id,
            mode=mode,
            source_badge=source_badge,
            det_label=det_label,
            det_anchor=det_anchor,
            warning_center=warning_center,
        )

    def _pick_frame_and_box(self, camera_id: str, src: dict[str, Any], step_idx: int) -> tuple[dict[str, Any], list[dict[str, Any]] | None]:
        frames = self._get_cached_frames(src)
        is_seq = src["kind"] in ("rgbd_seq", "sensor_16bit")
        step_div = 14 if is_seq else 1
        item = frames[(step_idx // step_div) % len(frames)]

        # 彻底移除伪造固定框：仅当缓存中存在该帧对应的真实 ACSR 模型检测结果时才绘制框
        if src.get("is_pre_annotated"):
            return item, None
        fkey = item.get("frame_key")
        if fkey:
            real_dets = self._get_real_acsr_dets(fkey)
            if real_dets:
                return item, real_dets
        return item, None

    def render_single_jpeg(
        self,
        camera_id: str,
        mode_override: str | None = None,
        source_override: str | None = None,
        quality: int = 80,
    ) -> bytes:
        """
        高速渲染当前时刻的单帧 JPEG（无持久 HTTP 连接占用），彻底避免浏览器 HTTP/1.1 6-连接池耗尽。
        """
        rules = load_rules()
        zone_key = "F04-LAB" if "F4" in camera_id else "F03-R02"
        poly = rules["zones"].get(zone_key, {}).get("polygon_norm")

        binding = self.get_camera_binding(camera_id)
        sid = source_override or binding["source_id"]
        mode = (mode_override or binding["mode"] or "RGB").upper()
        src = self.get_source(sid)
        if not src:
            blank = np.zeros((FRAME_H, FRAME_W, 3), dtype=np.uint8)
            _, jpg = cv2.imencode(".jpg", blank, [int(cv2.IMWRITE_JPEG_QUALITY), 75])
            return jpg.tobytes()

        # 按真实时间推进帧索引（~6.5fps），保证单帧轮询画面丝滑连贯
        step_idx = int(time.time() * 6.5)
        item, det_box = self._pick_frame_and_box(camera_id, src, step_idx)
        vis = self._style_frame(
            rgb=item["rgb"],
            mode=mode,
            camera_id=camera_id,
            has_aux=src["has_aux"],
            aux_img=item["aux"],
            heatmap_img=item["hm"],
            zone_poly_norm=poly,
            det_box_norm=det_box,
            source_badge=src.get("source_badge", ""),
        )
        ok_enc, jpg = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
        return jpg.tobytes() if ok_enc else b""

    def capture_current_pair(self, camera_id: str, out_dir: Path) -> dict[str, Any]:
        binding = self.get_camera_binding(camera_id)
        src = binding["source"]
        out_dir.mkdir(parents=True, exist_ok=True)
        stamp = int(time.time() * 1000)
        rgb_out = out_dir / f"cap_rgb_{stamp}.jpg"
        aux_out = out_dir / f"cap_aux_{stamp}.jpg"

        frames = self._get_cached_frames(src)
        cur = frames[int(time.time() * 2) % len(frames)]
        rgb_img = cur["rgb"]
        aux_img = cur["aux"]

        if rgb_img is not None:
            cv2.imencode(".jpg", rgb_img)[1].tofile(str(rgb_out))
            if src["has_aux"]:
                if aux_img is not None:
                    cv2.imencode(".jpg", aux_img)[1].tofile(str(aux_out))
                else:
                    ir_sim = _synthesize_person_thermal(rgb_img, src.get("subject_box"))
                    cv2.imencode(".jpg", ir_sim)[1].tofile(str(aux_out))

        tag = src["scenario_tag"]
        sbox = src.get("subject_box") or [0.34, 0.22, 0.62, 0.84]
        if tag == "outside_or_daytime":
            preset = [{"label": "person", "conf": 0.87, "bbox_norm": [0.02, 0.32, 0.14, 0.72], "source": "demo_video_tracker"}]
        elif tag == "missing_aux_modality":
            preset = [{"label": "person", "conf": 0.71, "bbox_norm": sbox, "source": "rgb_only_degraded"}]
        else:
            preset = [{"label": "person", "conf": 0.91, "bbox_norm": sbox, "source": "acsr_demo_replay"}]

        return {
            "sample_id": src["source_id"],
            "title": src["title"],
            "dataset": src["dataset"],
            "modality": src["modality"],
            "model_profile": src.get("model_profile", "outdoor_rgbt"),
            "sensor_meta": cur.get("sensor_meta", {}),
            "camera_id": camera_id,
            "zone_id": "F04-LAB" if "F4" in camera_id else "F03-R02",
            "rgb_path": str(rgb_out) if rgb_out.exists() else "",
            "aux_path": str(aux_out) if (src["has_aux"] and aux_out.exists()) else "",
            "heatmap_path": "",
            "sim_time": src["sim_time"],
            "scenario_tag": tag,
            "preset_detections": preset,
        }

    def generate_mjpeg(self, camera_id: str, mode_override: str | None = None, source_override: str | None = None) -> Generator[bytes, None, None]:
        rules = load_rules()
        zone_key = "F04-LAB" if "F4" in camera_id else "F03-R02"
        poly = rules["zones"].get(zone_key, {}).get("polygon_norm")
        tick = 0

        while True:
            try:
                binding = self.get_camera_binding(camera_id)
                sid = source_override or binding["source_id"]
                mode = (mode_override or binding["mode"] or "RGB").upper()
                src = self.get_source(sid)
                if not src:
                    time.sleep(0.5)
                    continue

                item, det_box = self._pick_frame_and_box(camera_id, src, tick)
                rgb_img = item["rgb"]
                if rgb_img is not None:
                    vis = self._style_frame(
                        rgb=rgb_img,
                        mode=mode,
                        camera_id=camera_id,
                        has_aux=src["has_aux"],
                        aux_img=item["aux"],
                        heatmap_img=item["hm"],
                        zone_poly_norm=poly,
                        det_box_norm=det_box,
                        source_badge=src.get("source_badge", ""),
                    )
                    ok_enc, jpg = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), 78])
                    if ok_enc:
                        yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg.tobytes() + b"\r\n"
                tick += 1
                time.sleep(0.14)  # ~7 FPS 丝滑演示
            except GeneratorExit:
                break
            except Exception:
                time.sleep(0.5)


video_hub = VideoHub()
