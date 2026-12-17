"""Runtime settings, all from env so compose can override them."""
import os
from pathlib import Path

MODELS = Path(os.environ.get("MODELS_DIR", "/models"))
SPEC = Path(os.environ.get("SPEC_PATH", "/app/spec/stirling-document.schema.json"))
GATEWAY_URL = os.environ.get("GATEWAY_URL", "http://gateway:8600").rstrip("/")
DOCLING_URL = os.environ.get("DOCLING_URL", "").rstrip("/")
VLM_BASE_URL = os.environ.get("VLM_BASE_URL", "").rstrip("/")
VLM_MODEL = os.environ.get("VLM_MODEL", "")
VLM_API_KEY = os.environ.get("VLM_API_KEY", "")
THREADS = int(os.environ.get("ENGINE_THREADS", "4"))
USE_CUDA = os.environ.get("ENGINE_CUDA", "0") == "1"
FAST_TIMEOUT = float(os.environ.get("FAST_TIMEOUT_S", "60"))
VLM_TIMEOUT = float(os.environ.get("VLM_TIMEOUT_S", "300"))
DOCLING_TIMEOUT = float(os.environ.get("DOCLING_TIMEOUT_S", "900"))
# Render scale for layout/table models: 2.0 = 144 dpi, px / SCALE = PDF points.
SCALE = 2.0
