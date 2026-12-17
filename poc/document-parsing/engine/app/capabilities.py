"""GET /capabilities: cheap checks only (the gateway waits 2.5 s at most)."""
import json
import threading
import time
from pathlib import Path

import httpx

from . import vlm_openai
from .features import llm
from .config import DOCLING_URL, MODELS
from .models import runtime_label

MODELS_JSON = Path(__file__).resolve().parent.parent / "models.json"
NEEDS = {"layout": ["heron", "ppdlplusl"], "order": ["heron", "ppdlv2"], "tables": ["heron", "slanet"],
         "forms": ["ffdetr"], "ocr": ["rapidocr"], "auto": ["heron", "slanet", "ffdetr", "rapidocr"]}
_docling = {"at": 0.0, "ok": False, "info": None}


def _probe_loop():
    """Background probe, so /capabilities never waits on DNS or connects (the gateway allows 2.5 s)."""
    while True:
        try:
            r = httpx.get(f"{DOCLING_URL}/health", timeout=2.0)
            _docling.update(ok=r.status_code == 200, info=r.json() if r.status_code == 200 else None)
        except (httpx.HTTPError, ValueError) as e:
            _docling.update(ok=False, info=type(e).__name__)
        _docling["at"] = time.time()
        time.sleep(15)


if DOCLING_URL:
    threading.Thread(target=_probe_loop, daemon=True).start()


def docling_health():
    if not DOCLING_URL:
        return False, "DOCLING_URL is not set (start compose with --profile docling)"
    if not _docling["at"]:
        return False, f"docling sidecar at {DOCLING_URL} not probed yet"
    return _docling["ok"], None if _docling["ok"] else f"docling sidecar not reachable at {DOCLING_URL}"


def model_entries():
    data = json.loads(MODELS_JSON.read_text(encoding="utf-8"))
    out = []
    for m in data["models"]:
        present = (MODELS / m["path"]).exists() if m.get("path") else None  # None: lives in the docling sidecar
        rt = m.get("runtime") or runtime_label()
        out.append({k: m.get(k) for k in ("id", "group", "licence", "sizeMb", "sha256", "source", "url")} |
                   {"runtime": rt, "present": present})
    return out


def capabilities():
    models = model_entries()
    present = {m["group"] for m in models if m["present"]}
    modes = []
    for mode, needs in NEEDS.items():
        missing = [n for n in needs if n not in present]
        modes.append({"id": mode, "available": not missing, "runtimes": ["server"],
                      **({"reason": f"missing model files: {', '.join(missing)}"} if missing else {})})
    d_ok, d_why = docling_health()
    modes.append({"id": "docling", "available": d_ok, "runtimes": ["server"], **({"reason": d_why} if d_why else {})})
    backends = (["openai"] if vlm_openai.configured() else []) + (["granite"] if d_ok else [])
    v = {"id": "vision", "available": bool(backends), "runtimes": ["server"], "backends": backends}
    if not backends:
        v["reason"] = ("no vision backend: set VLM_BASE_URL + VLM_MODEL for an OpenAI-compatible endpoint, "
                       f"or run the docling profile for granite-docling ({d_why})")
    modes.append(v)

    features = {"searchable": {"available": "rapidocr" in present}, "redact": {"available": True},
                "fill": {"available": True}, "trust": {"available": True}, "llm": llm.status()}
    return {"modes": modes, "models": models, "features": features, "runtime": runtime_label(),
            "docling": _docling["info"] if d_ok else None}
