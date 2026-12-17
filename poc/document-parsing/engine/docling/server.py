"""Docling sidecar: standard pipeline and granite-docling VLM, raw DoclingDocument JSON out."""
import math
import os
import tempfile
import threading
import time

from fastapi import FastAPI, File, HTTPException, Query, UploadFile

app = FastAPI(title="docling sidecar")
_lock = threading.Lock()
_conv = {}
ARTIFACTS = os.environ.get("DOCLING_ARTIFACTS_PATH", "/models")


def _device():
    try:
        import torch
        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"


def _standard():
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, TableStructureV2Options
    from docling.document_converter import DocumentConverter, PdfFormatOption
    # TableFormerV2 (Apache-2.0) instead of the default V1 weights (CDLA-Permissive-2.0).
    opts = PdfPipelineOptions(artifacts_path=ARTIFACTS, table_structure_options=TableStructureV2Options())
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)})


def _granite():
    from docling.datamodel import vlm_model_specs
    from docling.datamodel.accelerator_options import AcceleratorOptions
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import VlmPipelineOptions
    from docling.document_converter import DocumentConverter, PdfFormatOption
    from docling.pipeline.vlm_pipeline import VlmPipeline
    vlm = vlm_model_specs.GRANITEDOCLING_TRANSFORMERS.model_copy(deep=True)
    vlm.max_new_tokens = int(os.environ.get("GRANITE_MAX_TOKENS", "4096"))
    opts = VlmPipelineOptions(vlm_options=vlm, artifacts_path=ARTIFACTS,
                              accelerator_options=AcceleratorOptions(device=_device()))
    fmt = PdfFormatOption(pipeline_cls=VlmPipeline, pipeline_options=opts)
    return DocumentConverter(format_options={InputFormat.PDF: fmt})


def _get(kind):
    with _lock:
        if kind not in _conv:
            _conv[kind] = _standard() if kind == "standard" else _granite()
        return _conv[kind]


@app.get("/health")
def health():
    return {"ok": True, "device": _device(), "loaded": sorted(_conv)}


def _clean(v):
    """NaN and inf are not valid JSON; docling's confidence scores can hold them."""
    if isinstance(v, float):
        return v if math.isfinite(v) else None
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_clean(x) for x in v]
    return v


def _run(kind, data, first, last):
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as f:
        f.write(data)
        path = f.name
    try:
        conv = _get(kind)
        t = time.perf_counter()
        kw = {"page_range": (first, last)} if first else {}
        r = conv.convert(path, **kw)
        ms = (time.perf_counter() - t) * 1000
        conf = None
        try:
            conf = r.confidence.model_dump(mode="json")
        except Exception:
            pass
        return _clean({"document": r.document.export_to_dict(), "confidence": conf, "ms": round(ms, 1),
                       "status": str(r.status), "device": _device(), "pipeline": kind})
    except Exception as e:
        raise HTTPException(500, f"{kind} failed: {e}")
    finally:
        os.unlink(path)


@app.post("/convert")
async def convert(file: UploadFile = File(...), first: int = Query(0), last: int = Query(0)):
    return _run("standard", await file.read(), first, last or first)


@app.post("/vlm")
async def vlm(file: UploadFile = File(...), first: int = Query(0), last: int = Query(0)):
    return _run("granite", await file.read(), first, last or first)
