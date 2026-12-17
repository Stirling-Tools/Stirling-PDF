"""Model engine HTTP API: /health, /capabilities, /parse."""
import time

from fastapi import FastAPI, File, HTTPException, Query, UploadFile

from .capabilities import capabilities
from .features.api import router as features_router
from .locks import pdfium_lock as _lock
from .modes import auto, docling, forms, layout, ocr, order, tables, vision
from .modes.common import Ctx
from .spec import validate

app = FastAPI(title="docparse engine", version="0.1")
MODES = {"layout": layout.run, "order": order.run, "tables": tables.run, "ocr": ocr.run, "forms": forms.run,
         "vision": vision.run, "docling": docling.run, "auto": auto.run}
app.include_router(features_router)


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/capabilities")
def caps():
    return capabilities()


@app.post("/parse")
def parse(file: UploadFile = File(...), mode: str = Query(...), layoutModel: str = Query("heron"),
          visionBackend: str = Query(""), vision: str = Query("0"), orderBy: str = Query("xycut")):
    if mode not in MODES:
        raise HTTPException(400, f"unknown mode {mode!r}; engine modes: {', '.join(MODES)}")
    if layoutModel not in ("heron", "pp"):
        raise HTTPException(400, "layoutModel must be heron or pp")
    data = file.file.read()
    if not data.startswith(b"%PDF"):
        raise HTTPException(400, "not a PDF")
    params = {"layoutModel": layoutModel, "visionBackend": visionBackend, "vision": vision, "orderBy": orderBy}
    with _lock:
        t = time.perf_counter()
        try:
            ctx = Ctx(data, file.filename or "upload.pdf", params)
            doc = MODES[mode](ctx)
        except RuntimeError as e:
            raise HTTPException(503, str(e))
        doc["run"]["wallMs"] = round((time.perf_counter() - t) * 1000, 1)
    validate(doc)
    return doc
