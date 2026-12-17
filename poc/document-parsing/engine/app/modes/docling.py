"""docling mode: proxy to the optional docling sidecar and map its DoclingDocument into the spec."""
import time

import httpx

from ..config import DOCLING_TIMEOUT, DOCLING_URL
from ..capabilities import _docling, docling_health
from ..docling_map import convert_with_stats
from ..spec import renumber


def call(ctx, route, first=0, last=0):
    """POST the PDF to the sidecar; returns its JSON (document, confidence, ms, device)."""
    if not DOCLING_URL:
        raise RuntimeError("DOCLING_URL is not set (start compose with --profile docling)")
    ok, why = docling_health()
    if not ok and _docling["at"] and time.time() - _docling["at"] < 30:
        raise RuntimeError(f"{why}; start compose with --profile docling")  # fail fast, skip the DNS wait
    params = {"first": first, "last": last} if first else {}
    try:
        r = httpx.post(f"{DOCLING_URL}/{route}", params=params, timeout=httpx.Timeout(DOCLING_TIMEOUT, connect=3.0),
                       files={"file": (ctx.name, ctx.doc.data, "application/pdf")})
    except httpx.HTTPError as e:
        raise RuntimeError(f"docling sidecar not reachable at {DOCLING_URL} ({type(e).__name__}); "
                           "start compose with --profile docling") from e
    if r.status_code != 200:
        raise RuntimeError(f"docling sidecar {route} answered {r.status_code}: {r.text[:300]}")
    return r.json()


def to_spec(ctx, res, engine):
    doc, notes = convert_with_stats(res["document"], ctx.name.rsplit(".", 1)[0], res.get("confidence"), engine)
    ctx.notes += notes
    renumber(doc["blocks"])
    return doc


def run(ctx):
    t0 = time.perf_counter()
    ctx.use("docling")
    with ctx.timed("docling"):
        res = call(ctx, "convert")
    doc = to_spec(ctx, res, "docling")
    n = max(1, len(doc["pages"]))
    for pg in doc["pages"]:
        pg["route"] = "solo: docling standard pipeline (layout, tableformer, ocr where needed)"
        pg["ms"] = round(res["ms"] / n, 1)
    doc["run"] = ctx.run("docling", (time.perf_counter() - t0) * 1000, device=res.get("device"))
    doc["run"]["runtime"] = f"docling torch {res.get('device')}"
    return doc
