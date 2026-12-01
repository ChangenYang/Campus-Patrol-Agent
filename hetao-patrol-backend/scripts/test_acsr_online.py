r"""
端到端实测本机 RTX 4060 的双模型 ACSR Online 推理：
1) 室内 RGB-D 权重 (indoor_nyu_rgbd_best.pt, 67.56 MB) -> 在真实 16-bit SUN RGB-D 传感器对上实测
2) 室外 RGBT 权重 (outdoor_llvip_rgbt_best.pt, 41.73 MB) -> 在真实夜间 RGB-IR 配对上实测
运行: .\.venv\Scripts\python.exe scripts\test_acsr_online.py
"""
import sys
import time
from pathlib import Path
import cv2

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.config import DATA_DIR, LOCAL_LLVIP_DIR, LOCAL_SUN_RGBD_DIR, REAL_SCENE_SAMPLES_DIR
from app.video_engine import decode_16bit_sensor_rgbd
from app.vision import check_acsr_runtime, run_multimodal_detection


def main():
    rt = check_acsr_runtime()
    print("=== ACSR Runtime Status ===")
    for k, v in rt.items():
        print(f"  {k}: {v}")
    if not rt["online_acsr_ready"]:
        print("ACSR runtime not ready yet!")
        sys.exit(1)

    tmp = DATA_DIR / "online_test"
    tmp.mkdir(parents=True, exist_ok=True)

    # Test 1: Indoor 16-bit Sensor SUN RGB-D -> indoor_nyu_rgbd_best.pt
    bgr, dep_vis, meta = decode_16bit_sensor_rgbd("SUN", REAL_SCENE_SAMPLES_DIR)
    if bgr is not None and dep_vis is not None:
        rgb_p = tmp / "sun16_rgb.jpg"
        dep_p = tmp / "sun16_dep.jpg"
        cv2.imencode(".jpg", bgr)[1].tofile(str(rgb_p))
        cv2.imencode(".jpg", dep_vis)[1].tofile(str(dep_p))
    else:
        rgb_p = LOCAL_SUN_RGBD_DIR / "SUNRGBD_001237" / "rgb.png"
        dep_p = LOCAL_SUN_RGBD_DIR / "SUNRGBD_001237" / "x.png"

    t0 = time.time()
    r_in = run_multimodal_detection(str(rgb_p), str(dep_p), "F03-R02", requested_mode="acsr_indoor")
    dt_in = (time.time() - t0) * 1000
    print(f"\n=== Test 1: Indoor RGB-D Online ({dt_in:.1f} ms) ===")
    print("  mode:", r_in["inference_mode"], "|", r_in["mode_note"])
    print("  detections:", len(r_in["detections"]), r_in["detections"][:5])
    print("  overlay:", r_in["overlay_url"])

    # Test 2: Outdoor/Campus RGBT -> outdoor_llvip_rgbt_best.pt
    llvip_dir = LOCAL_LLVIP_DIR / "190009"
    rgb2 = llvip_dir / "rgb.png"
    ir2 = llvip_dir / "x.png"
    t1 = time.time()
    r_out = run_multimodal_detection(str(rgb2), str(ir2), "F03-R02", requested_mode="acsr_outdoor")
    dt_out = (time.time() - t1) * 1000
    print(f"\n=== Test 2: Outdoor RGBT Online ({dt_out:.1f} ms) ===")
    print("  mode:", r_out["inference_mode"], "|", r_out["mode_note"])
    print("  detections:", len(r_out["detections"]), r_out["detections"][:5])
    print("  overlay:", r_out["overlay_url"])

    assert r_in["inference_mode"].startswith("acsr_online:"), r_in
    assert r_out["inference_mode"].startswith("acsr_online:"), r_out
    print("\n=== BOTH INDOOR RGB-D AND OUTDOOR RGBT ONLINE ACSR VERIFIED OK ===")


if __name__ == "__main__":
    main()
