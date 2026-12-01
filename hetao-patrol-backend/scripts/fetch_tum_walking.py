"""
可选工具脚本：下载 TUM RGB-D 室内动态行人走动序列 (freiburg3_walking_static) 并抽取 8 组对齐的 RGB+Depth 帧
到 data/samples/tum_walking/，让系统直接具备真实室内动态人员走动 RGB-D 视频帧回放能力。
"""
from pathlib import Path
import shutil
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "samples" / "tum_walking"
URL = "https://cvg.cit.tum.de/rgbd/dataset/freiburg3/rgbd_dataset_freiburg3_walking_static.tgz"


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    tgz_path = OUT_DIR / "tum_walking_static.tgz"
    print(f"Downloading {URL} ...")
    urllib.request.urlretrieve(URL, str(tgz_path))
    print("Extracting 8 evenly spaced RGB + Depth frames ...")
    (OUT_DIR / "rgb").mkdir(exist_ok=True)
    (OUT_DIR / "depth").mkdir(exist_ok=True)
    with tarfile.open(tgz_path, "r:gz") as tar:
        rgb_members = sorted([m for m in tar.getmembers() if "/rgb/" in m.name and m.name.endswith(".png")], key=lambda m: m.name)
        dep_members = sorted([m for m in tar.getmembers() if "/depth/" in m.name and m.name.endswith(".png")], key=lambda m: m.name)
        step_r = max(1, len(rgb_members) // 8)
        step_d = max(1, len(dep_members) // 8)
        for i in range(min(8, len(rgb_members))):
            rm = rgb_members[i * step_r]
            dm = dep_members[min(i * step_d, len(dep_members) - 1)]
            with tar.extractfile(rm) as src, open(OUT_DIR / "rgb" / f"frame_{i+1:02d}.png", "wb") as dst:
                shutil.copyfileobj(src, dst)
            with tar.extractfile(dm) as src, open(OUT_DIR / "depth" / f"frame_{i+1:02d}.png", "wb") as dst:
                shutil.copyfileobj(src, dst)
    tgz_path.unlink(missing_ok=True)
    print(f"Done! Saved 8 dynamic indoor RGB-D frame pairs to {OUT_DIR}")


if __name__ == "__main__":
    main()
