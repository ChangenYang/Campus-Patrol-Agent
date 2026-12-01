from pathlib import Path
import json
import os
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8000"))

AGENT_PROVIDER = os.getenv("AGENT_PROVIDER", "gemini").strip().lower()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
LLM_TIMEOUT_SEC = float(os.getenv("LLM_TIMEOUT_SEC", "30"))

INFERENCE_MODE = os.getenv("INFERENCE_MODE", "acsr_online").strip().lower()
ACSR_REPO_PATH = os.getenv("ACSR_REPO_PATH", str(BASE_DIR / "acsr_repo")).strip()
ACSR_INDOOR_WEIGHT = os.getenv("ACSR_INDOOR_WEIGHT", str(BASE_DIR / "acsr_weights" / "indoor_nyu_rgbd_best.pt")).strip()
ACSR_OUTDOOR_WEIGHT = os.getenv("ACSR_OUTDOOR_WEIGHT", str(BASE_DIR / "acsr_weights" / "outdoor_llvip_rgbt_best.pt")).strip()
ACSR_WEIGHT_PATH = os.getenv("ACSR_WEIGHT_PATH", ACSR_INDOOR_WEIGHT).strip()
ACSR_DEVICE = os.getenv("ACSR_DEVICE", "0").strip()
ACSR_CONF_THRES = float(os.getenv("ACSR_CONF_THRES", "0.25"))

DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "patrol.db"
EVIDENCE_DIR = DATA_DIR / "evidence"
SAMPLES_DIR = DATA_DIR / "samples"
RULES_PATH = BASE_DIR / "rules.json"
RULES_MD_PATH = BASE_DIR / "RULES.md"

# 可选：通过环境变量挂载外部多模态数据集与实景样本包（未配置时默认指向 data/ 下相对目录并自动降级）
LOCAL_SUN_RGBD_DIR = Path(os.getenv("LOCAL_SUN_RGBD_DIR", str(DATA_DIR / "datasets" / "SUN_RGBD_N" / "single")))
LOCAL_NYU_RGBD_DIR = Path(os.getenv("LOCAL_NYU_RGBD_DIR", str(DATA_DIR / "datasets" / "NYU_det19_N" / "single")))
LOCAL_LLVIP_DIR = Path(os.getenv("LOCAL_LLVIP_DIR", str(DATA_DIR / "datasets" / "LLVIP" / "single")))
REAL_SCENE_SAMPLES_DIR = Path(os.getenv("REAL_SCENE_SAMPLES_DIR", str(DATA_DIR / "real_scenes")))

for _d in (DATA_DIR, EVIDENCE_DIR, SAMPLES_DIR, BASE_DIR / "acsr_weights"):
    _d.mkdir(parents=True, exist_ok=True)


def load_rules() -> dict:
    with open(RULES_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def save_rules(rules: dict) -> None:
    with open(RULES_PATH, "w", encoding="utf-8") as f:
        json.dump(rules, f, ensure_ascii=False, indent=2)
