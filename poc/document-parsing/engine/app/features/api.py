"""HTTP routes for the feature demos. PDFs travel base64 in JSON so the gateway proxies one shape."""
import base64
import json

from fastapi import APIRouter, Body, File, Form, HTTPException, Query, UploadFile

from ..locks import pdfium_lock
from . import fill as fill_mod, llm, redact as redact_mod, searchable, trust as trust_mod

router = APIRouter(prefix="/feature")


def _pdf(file):
    data = file.file.read()
    if not data.startswith(b"%PDF"):
        raise HTTPException(400, "not a PDF")
    return data


def _json(text, what):
    try:
        return json.loads(text)
    except ValueError:
        raise HTTPException(400, f"{what} must be JSON")


def _b64(data):
    return base64.b64encode(data).decode("ascii")


@router.post("/searchable")
def make_searchable(file: UploadFile = File(...), force: str = Query("0")):
    data = _pdf(file)
    with pdfium_lock:
        out, report = searchable.make_searchable(data, force=force == "1")
    return {"pdf": _b64(out), "bytes": len(out), **report}


@router.post("/redact")
def redact(file: UploadFile = File(...), targets: str = Form(...), ocr: str = Query("0")):
    data, items = _pdf(file), _json(targets, "targets")
    with pdfium_lock:
        out, report = redact_mod.redact(data, items)
        if ocr == "1":
            out, report["ocr"] = searchable.make_searchable(out)
    return {"pdf": _b64(out), "bytes": len(out), **report}


@router.post("/fill")
def fill(file: UploadFile = File(...), values: str = Form(...)):
    out, report = fill_mod.fill(_pdf(file), _json(values, "values"))
    return {"pdf": _b64(out), "bytes": len(out), **report}


@router.post("/trust")
def trust(file: UploadFile = File(...)):
    return trust_mod.trust(_pdf(file))


@router.post("/extract-llm")
def extract_llm(body: dict = Body(...)):
    try:
        return {"fields": llm.extract(body.get("schema") or {}, body.get("blocks") or [])}
    except RuntimeError as e:
        raise HTTPException(503, str(e))
