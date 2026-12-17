"""vision mode: granite-docling (sidecar) or an OpenAI-compatible VLM; text matched back for boxes."""
import time

from .. import md_blocks, vlm_openai
from ..config import DOCLING_URL, SCALE
from ..spec import block, document, page_entry, renumber
from ..textmatch import Matcher
from . import docling as dl
from .common import text_layer


def backend(ctx):
    want = ctx.params.get("visionBackend")
    if want in ("granite", "openai"):
        return want
    return "openai" if vlm_openai.configured() else "granite" if DOCLING_URL else None


def openai_page(ctx, page):
    """Markdown blocks for one page, boxes from the PDF text layer (none on scans)."""
    ctx.use("vision")
    with ctx.timed("vision"):
        md, usage = vlm_openai.page_markdown(page.render(SCALE))
    m = Matcher(page.chars())
    out = []
    for k, b in enumerate(md_blocks.parse(md)):
        box, score = m.match(b["text"].replace("\n", " ")) if m.toks else (None, 0)
        kw = {"cells": b["cells"]} if b.get("cells") else {}
        if b.get("level"):
            kw["level"] = min(6, b["level"])
        out.append(block(page, b["type"], b["text"], box, "vision", k, None, source="matched" if box else "none", **kw))
    if usage:
        ctx.extra.setdefault("vision", {}).setdefault("usage", []).append({"page": page.no, **usage})
    return out


def granite_pages(ctx, first=0, last=0):
    """granite-docling via the sidecar; returns the mapped spec doc."""
    ctx.use("vision")
    with ctx.timed("vision"):
        res = dl.call(ctx, "vlm", first, last)
    doc = dl.to_spec(ctx, res, "vision")
    ctx.extra.setdefault("vision", {})["device"] = res.get("device")
    return doc, res


def run(ctx):
    t0 = time.perf_counter()
    be = backend(ctx)
    if be is None:
        raise RuntimeError("vision needs VLM_BASE_URL + VLM_MODEL (openai backend) or DOCLING_URL (granite backend)")
    if be == "granite":
        doc, res = granite_pages(ctx)
        n = max(1, len(doc["pages"]))
        for pg in doc["pages"]:
            pg.update(route=f"solo: vision granite-docling-258M ({res.get('device')})", ms=round(res["ms"] / n, 1))
        doc["run"] = ctx.run("vision", (time.perf_counter() - t0) * 1000, visionBackend="granite",
                             device=res.get("device"))
        doc["run"]["runtime"] = f"transformers {res.get('device')}"
        return doc
    pages, blocks = [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        blocks += openai_page(ctx, p)
        pages.append(page_entry(p, "vision", text_layer(p), ms=round((time.perf_counter() - ts) * 1000, 1),
                                route=f"solo: vision {vlm_openai.VLM_MODEL}, boxes matched to the text layer"))
    renumber(blocks)
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run(
        "vision", (time.perf_counter() - t0) * 1000, visionBackend="openai", model=vlm_openai.VLM_MODEL), ctx.extra)
