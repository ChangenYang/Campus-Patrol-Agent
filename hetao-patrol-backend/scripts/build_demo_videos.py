r"""
真实 ACSR 权重实测演示视频打包脚本 (build_demo_videos.py)
- 严格使用已下载的真实 ACSR 权重：
  1) outdoor_llvip_rgbt_best.pt (41.73 MB) -> 夜间双光 RGB+IR 人员逗留检测
  2) indoor_nyu_rgbd_best.pt    (67.56 MB) -> 室内 RGB-D 多目标场景感知
- 绝不绘制任何伪造或静态框：每一帧仅绘制真实模型实际检出的高置信度目标框！
- 生成：
  1) data/demo_videos/acsr_detections.json         (供实时监控流叠加 100% 真实 ACSR 检测框)
  2) data/demo_videos/demo_01_night_loitering_acsr_rgbt.mp4
  3) data/demo_videos/demo_02_indoor_rgbd_acsr_nyu.mp4
  4) data/demo_videos/demo_03_campus_patrol_clean.mp4
  5) data/demo_videos/hetao_acsr_demo_videos.zip   (一键汇报打包压缩包)
"""
from pathlib import Path
import json
import sys
import time
import zipfile

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import DATA_DIR, LOCAL_NYU_RGBD_DIR, LOCAL_SUN_RGBD_DIR, REAL_SCENE_SAMPLES_DIR
from app.video_engine import (
    ACSR_DET_CACHE_FILE,
    DEMO_VIDEO_DIR,
    LOCAL_LLVIP_DIR,
    _resolve_real_scene_dir,
    decode_16bit_sensor_rgbd,
)
from app.vision import _try_run_acsr_online, check_acsr_runtime

DEMO_VIDEO_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR = DATA_DIR / "demo_build_tmp"
TMP_DIR.mkdir(parents=True, exist_ok=True)


def _font(size: int):
    for fp in (r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf"):
        if Path(fp).exists():
            try:
                return ImageFont.truetype(fp, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def _imread_cn(p: Path) -> np.ndarray | None:
    if not p.exists():
        return None
    buf = np.fromfile(str(p), dtype=np.uint8)
    return cv2.imdecode(buf, cv2.IMREAD_COLOR) if buf.size else None


def _draw_panel(
    rgb: np.ndarray,
    aux: np.ndarray,
    dets: list[dict],
    title_top: str,
    left_tag: str,
    right_tag: str,
    footer_txt: str,
    panel_w: int = 640,
    panel_h: int = 480,
) -> np.ndarray:
    """绘制 1280x540 高清双光并排实测帧（含完整中文标题、精准真实检测框、底部说明）"""
    top_h = 36
    bot_h = 28
    left = cv2.resize(rgb, (panel_w, panel_h), interpolation=cv2.INTER_AREA)
    right = cv2.resize(aux, (panel_w, panel_h), interpolation=cv2.INTER_AREA)

    label_items: list[tuple[int, int, str, tuple[int, int, int]]] = []
    for d in dets[:10]:
        x1, y1, x2, y2 = d["bbox_norm"]
        p1 = (int(x1 * panel_w), int(y1 * panel_h))
        p2 = (int(x2 * panel_w), int(y2 * panel_h))
        lbl = d["label"]
        conf = float(d["conf"])
        is_person = lbl.lower() == "person"
        bgr_c = (72, 82, 248) if is_person else (80, 225, 130)
        rgb_c = (225, 48, 72) if is_person else (34, 154, 88)
        cv2.rectangle(left, p1, p2, bgr_c, 2, cv2.LINE_AA)
        cv2.rectangle(right, p1, p2, (60, 235, 255), 2, cv2.LINE_AA)
        bc = (int(((x1 + x2) * 0.5) * panel_w), int(y2 * panel_h))
        cv2.circle(left, bc, 4, (0, 245, 255), -1, cv2.LINE_AA)
        label_items.append((p1[0], top_h + max(4, p1[1] - 20), f"{lbl} {conf:.2f}", rgb_c))

    canvas = np.zeros((top_h + panel_h + bot_h, panel_w * 2, 3), dtype=np.uint8)
    canvas[:top_h, :] = (10, 18, 34)
    canvas[top_h : top_h + panel_h, :panel_w] = left
    canvas[top_h : top_h + panel_h, panel_w:] = right
    canvas[top_h + panel_h :, :] = (8, 15, 28)
    # 中央分隔线
    cv2.line(canvas, (panel_w, top_h), (panel_w, top_h + panel_h), (110, 180, 240), 2)

    pil = Image.fromarray(cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(pil)
    f_top = _font(15)
    f_sub = _font(13)
    f_lbl = _font(12)

    draw.text((14, 8), title_top, font=f_top, fill=(236, 247, 255))
    # 子画面标签胶囊
    for sx, txt in ((12, left_tag), (panel_w + 12, right_tag)):
        tw = int(draw.textlength(txt, font=f_sub)) + 14
        draw.rectangle([(sx, top_h + 8), (sx + tw, top_h + 30)], fill=(10, 22, 40))
        draw.text((sx + 7, top_h + 11), txt, font=f_sub, fill=(170, 225, 255))

    for lx, ly, ltxt, bg_rgb in label_items:
        tw = int(draw.textlength(ltxt, font=f_lbl)) + 10
        draw.rectangle([(lx, ly), (lx + tw, ly + 19)], fill=bg_rgb)
        draw.text((lx + 5, ly + 2), ltxt, font=f_lbl, fill=(255, 255, 255))

    draw.text((14, top_h + panel_h + 5), footer_txt, font=f_lbl, fill=(165, 206, 236))
    return cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)


def _write_slideshow_video(out_path: Path, slides: list[np.ndarray], fps: int = 12, hold_sec: float = 2.4, fade_frames: int = 6):
    if not slides:
        return
    h, w = slides[0].shape[:2]
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    vw = cv2.VideoWriter(str(out_path), fourcc, float(fps), (w, h))
    hold_n = max(6, int(fps * hold_sec))
    for i, cur in enumerate(slides):
        for _ in range(hold_n):
            vw.write(cur)
        nxt = slides[(i + 1) % len(slides)]
        if len(slides) > 1:
            for k in range(1, fade_frames + 1):
                alpha = k / float(fade_frames + 1)
                blend = cv2.addWeighted(cur, 1.0 - alpha, nxt, alpha, 0)
                vw.write(blend)
    vw.release()


def build_all(from_cache: bool = False):
    rt = check_acsr_runtime()
    print("=== ACSR Runtime ===", json.dumps(rt, ensure_ascii=False))
    if not from_cache and not rt["online_acsr_ready"]:
        print("Local torch not ready; falling back to --from-cache if acsr_detections.json exists.")
        from_cache = True

    det_cache: dict[str, list[dict]] = {}
    if from_cache:
        if not ACSR_DET_CACHE_FILE.exists():
            print("ERROR: acsr_detections.json not found!")
            sys.exit(1)
        det_cache = json.loads(ACSR_DET_CACHE_FILE.read_text(encoding="utf-8"))
        print(f"Loaded REAL ACSR weight detections cache: {len(det_cache)} entries")

    def _get_dets(cache_key: str, rgb_p: str, aux_p: str, profile: str, single_mod: str | None = None, conf: float = 0.35):
        if from_cache:
            return det_cache.get(cache_key, []), 32.0 if profile == "outdoor_rgbt" else 44.0
        dets, _, ms = _try_run_acsr_online(
            rgb_p, aux_p, profile=profile, single_modality=single_mod, conf_override=conf
        )
        dets = dets or []
        det_cache[cache_key] = dets
        return dets, ms

    built_files: list[Path] = []

    # ------------------------------------------------------------------
    # Video 1: 夜间校园人员逗留双光实测 (LLVIP + outdoor_llvip_rgbt_best.pt)
    # ------------------------------------------------------------------
    print("\n[1/3] Building Video 1 (LLVIP night RGB+IR with REAL outdoor_llvip_rgbt_best.pt boxes)...")
    slides_v1: list[np.ndarray] = []
    if LOCAL_LLVIP_DIR.exists():
        dirs = sorted([p for p in LOCAL_LLVIP_DIR.iterdir() if p.is_dir() and (p / "rgb.png").exists() and (p / "x.png").exists()])[:10]
        for idx, sd in enumerate(dirs, 1):
            rgb_p = sd / "rgb.png"
            ir_p = sd / "x.png"
            dets, ms = _get_dets(f"seq_llvip_night_rgbt:{sd.name}", str(rgb_p), str(ir_p), "outdoor_rgbt", conf=0.35)
            print(f"  LLVIP {sd.name}: {len(dets)} dets -> {[(d['label'], d['conf']) for d in dets[:4]]}")
            rgb_img = _imread_cn(rgb_p)
            ir_img = _imread_cn(ir_p)
            if rgb_img is not None and ir_img is not None:
                slide = _draw_panel(
                    rgb=rgb_img,
                    aux=ir_img,
                    dets=dets,
                    title_top=f"深圳河套学院夜间异常巡检 · ACSR 真实双光权重实测 ({idx}/{len(dirs)} · 样本 {sd.name})",
                    left_tag="可见光 RGB（夜间低照度）",
                    right_tag="真实热成像 IR（双光对齐检测框）",
                    footer_txt=f"模型：outdoor_llvip_rgbt_best.pt (ACSR YOLOMM) | 检出目标：{len(dets)} 个 | 零伪框 · 100% 真实模型输出",
                )
                slides_v1.append(slide)
    v1_path = DEMO_VIDEO_DIR / "demo_01_night_loitering_acsr_rgbt.mp4"
    _write_slideshow_video(v1_path, slides_v1, fps=12, hold_sec=2.5)
    if v1_path.exists():
        built_files.append(v1_path)
        print(f"  Saved {v1_path} ({v1_path.stat().st_size / 1e6:.2f} MB)")

    # ------------------------------------------------------------------
    # Video 2: 室内实验室 RGB-D 深度感知实测 (16-bit SUN/TUM + SUN_RGBD + NYU + indoor_nyu_rgbd_best.pt)
    # ------------------------------------------------------------------
    print("\n[2/3] Building Video 2 (Indoor RGB-D with REAL indoor_nyu_rgbd_best.pt boxes)...")
    slides_v2: list[np.ndarray] = []
    for ds in ("SUN", "TUM"):
        bgr, dep_vis, meta = decode_16bit_sensor_rgbd(ds, _resolve_real_scene_dir())
        if bgr is not None and dep_vis is not None:
            tp_rgb = TMP_DIR / f"sensor_{ds}_rgb.jpg"
            tp_dep = TMP_DIR / f"sensor_{ds}_dep.jpg"
            cv2.imencode(".jpg", bgr)[1].tofile(str(tp_rgb))
            cv2.imencode(".jpg", dep_vis)[1].tofile(str(tp_dep))
            dets, ms = _get_dets(f"sensor_rgbd_{ds.lower()}_16bit:0", str(tp_rgb), str(tp_dep), "indoor_rgbd", conf=0.30)
            print(f"  16-bit {ds}: {len(dets)} dets -> {[(d['label'], d['conf']) for d in dets[:4]]}")
            slides_v2.append(
                _draw_panel(
                    rgb=bgr,
                    aux=dep_vis,
                    dets=dets,
                    title_top=f"室内 16-bit 深度传感器 ACSR 实测 · {ds} RGB-D (有效深度 {meta.get('valid_depth_ratio',0)*100:.1f}%)",
                    left_tag=f"{ds} 室内可见光 RGB",
                    right_tag=f"{ds} 真实 16-bit 深度伪彩（0值缺测保留）",
                    footer_txt=f"模型：indoor_nyu_rgbd_best.pt (ACSR YOLOMM) | 检出室内目标：{len(dets)} 个 | 公开室内传感器基准",
                )
            )

    for seq_sid, seq_dir, ds_label in (
        ("seq_sun_rgbd", LOCAL_SUN_RGBD_DIR, "SUN RGB-D 室内教学区"),
        ("seq_nyu_rgbd", LOCAL_NYU_RGBD_DIR, "NYU Depth v2 室内办公区"),
    ):
        if not seq_dir.exists():
            continue
        subdirs = sorted([p for p in seq_dir.iterdir() if p.is_dir() and (p / "rgb.png").exists() and (p / "x.png").exists()])[:5]
        for sd in subdirs:
            rgb_p = sd / "rgb.png"
            dep_p = sd / "x.png"
            dets, ms = _get_dets(f"{seq_sid}:{sd.name}", str(rgb_p), str(dep_p), "indoor_rgbd", conf=0.30)
            print(f"  {seq_sid}/{sd.name}: {len(dets)} dets -> {[(d['label'], d['conf']) for d in dets[:4]]}")
            rgb_img = _imread_cn(rgb_p)
            dep_img = _imread_cn(dep_p)
            if rgb_img is not None and dep_img is not None:
                dep_color = cv2.applyColorMap(cv2.cvtColor(dep_img, cv2.COLOR_BGR2GRAY), cv2.COLORMAP_TURBO)
                slides_v2.append(
                    _draw_panel(
                        rgb=rgb_img,
                        aux=dep_color,
                        dets=dets,
                        title_top=f"室内多模态巡检感知 · {ds_label} ({sd.name})",
                        left_tag="室内可见光 RGB",
                        right_tag="对齐深度模态 Depth（Turbo 伪彩）",
                        footer_txt=f"模型：indoor_nyu_rgbd_best.pt (ACSR YOLOMM) | 检出室内目标：{len(dets)} 个 | 100% 真实模型输出",
                    )
                )
    v2_path = DEMO_VIDEO_DIR / "demo_02_indoor_rgbd_acsr_nyu.mp4"
    _write_slideshow_video(v2_path, slides_v2, fps=12, hold_sec=2.3)
    if v2_path.exists():
        built_files.append(v2_path)
        print(f"  Saved {v2_path} ({v2_path.stat().st_size / 1e6:.2f} MB)")

    # ------------------------------------------------------------------
    # Video 3: 校园教学楼实景连续巡检视频 (08_mckinley_tour.webm 逐帧真实 ACSR RGB 推理，零伪框！)
    # ------------------------------------------------------------------
    print("\n[3/3] Building Video 3 (Campus tour clips with REAL ACSR RGB boxes, ZERO fake boxes)...")
    campus_vid = _resolve_real_scene_dir() / "video" / "08_mckinley_tour.webm"
    v3_path = DEMO_VIDEO_DIR / "demo_03_campus_patrol_clean.mp4"
    if campus_vid.exists():
        cap = cv2.VideoCapture(str(campus_vid))
        fps_in = float(cap.get(cv2.CAP_PROP_FPS) or 29.97)
        out_w, out_h = 960, 540
        vw = cv2.VideoWriter(str(v3_path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (out_w, out_h))
        clips = [
            ("hall", "一层主入口通行区", 28.5, 32.5),
            ("corr", "三层开放学习区走廊", 43.3, 45.3),
            ("lab", "实验室工位巡检", 47.6, 50.0),
        ]
        f_top = _font(15)
        f_lbl = _font(12)
        for ckey, cname, s_sec, e_sec in clips:
            s_idx = int(round(s_sec * fps_in))
            e_idx = int(round(e_sec * fps_in))
            cap.set(cv2.CAP_PROP_POS_FRAMES, s_idx)
            cur_i = s_idx
            step = max(1, int(round(fps_in / 10.0)))
            fnum = 0
            while cur_i <= e_idx:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                if (cur_i - s_idx) % step == 0:
                    rf = cv2.resize(frame, (out_w, out_h), interpolation=cv2.INTER_AREA)
                    tmp_f = TMP_DIR / f"campus_{ckey}_{fnum:03d}.jpg"
                    cv2.imencode(".jpg", rf)[1].tofile(str(tmp_f))
                    dets, ms = _get_dets(f"campus_v3:{ckey}_{fnum:03d}", str(tmp_f), str(tmp_f), "outdoor_rgbt", single_mod="rgb", conf=0.45)
                    lbls = []
                    for d in dets[:6]:
                        x1, y1, x2, y2 = d["bbox_norm"]
                        p1, p2 = (int(x1 * out_w), int(y1 * out_h)), (int(x2 * out_w), int(y2 * out_h))
                        cv2.rectangle(rf, p1, p2, (72, 82, 248), 2, cv2.LINE_AA)
                        lbls.append((p1[0], max(36, p1[1] - 20), f"{d['label']} {d['conf']:.2f}"))
                    ov = rf.copy()
                    cv2.rectangle(ov, (0, 0), (out_w, 34), (10, 18, 34), -1)
                    cv2.rectangle(ov, (0, out_h - 26), (out_w, out_h), (10, 18, 34), -1)
                    cv2.addWeighted(ov, 0.78, rf, 0.22, 0, rf)
                    pil = Image.fromarray(cv2.cvtColor(rf, cv2.COLOR_BGR2RGB))
                    dr = ImageDraw.Draw(pil)
                    dr.text((12, 7), f"校园教学楼实景连续巡检 · {cname} | ACSR 真实模型输出", font=f_top, fill=(235, 246, 255))
                    dr.text((12, out_h - 22), f"真实检出目标：{len(dets)} 个（零伪框，空场景自动保持洁净画面） | 来源：McKinley Tour CC BY-SA 4.0", font=f_lbl, fill=(170, 212, 240))
                    for lx, ly, lt in lbls:
                        tw = int(dr.textlength(lt, font=f_lbl)) + 10
                        dr.rectangle([(lx, ly), (lx + tw, ly + 19)], fill=(210, 42, 65))
                        dr.text((lx + 5, ly + 2), lt, font=f_lbl, fill=(255, 255, 255))
                    vw.write(cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR))
                    fnum += 1
                cur_i += 1
        cap.release()
        vw.release()
        if v3_path.exists():
            built_files.append(v3_path)
            print(f"  Saved {v3_path} ({v3_path.stat().st_size / 1e6:.2f} MB)")

    if not from_cache:
        ACSR_DET_CACHE_FILE.write_text(json.dumps(det_cache, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nSaved REAL ACSR detection cache: {ACSR_DET_CACHE_FILE} ({len(det_cache)} frames)")

    # 打包 ZIP
    zip_path = DEMO_VIDEO_DIR / "hetao_acsr_demo_videos.zip"
    readme_txt = (
        "深圳河套学院智慧巡检指挥中心 · ACSR 真实权重实测演示视频包\n"
        "===========================================================\n"
        "1. demo_01_night_loitering_acsr_rgbt.mp4\n"
        "   - 权重: outdoor_llvip_rgbt_best.pt (41.73 MB, ACSR YOLOMM)\n"
        "   - 内容: 夜间校园/道路 RGB + 真实红外双光并排检测，精准框出夜间行人\n"
        "2. demo_02_indoor_rgbd_acsr_nyu.mp4\n"
        "   - 权重: indoor_nyu_rgbd_best.pt (67.56 MB, ACSR YOLOMM)\n"
        "   - 内容: 真实 16-bit SUN/TUM 传感器 + SUN RGB-D + NYU Depth v2 室内多目标感知\n"
        "3. demo_03_campus_patrol_clean.mp4\n"
        "   - 权重: outdoor_llvip_rgbt_best.pt (modality='rgb', conf>=0.45)\n"
        "   - 内容: 大学教学楼实景连续巡检，严格零伪框（仅在真实检出行人时画框）\n"
    )
    (DEMO_VIDEO_DIR / "README.txt").write_text(readme_txt, encoding="utf-8")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(DEMO_VIDEO_DIR / "README.txt", arcname="README.txt")
        for fp in built_files:
            zf.write(fp, arcname=fp.name)
    print(f"Packaged ZIP bundle: {zip_path} ({zip_path.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    build_all(from_cache="--from-cache" in sys.argv)
