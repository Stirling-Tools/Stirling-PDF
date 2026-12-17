"""auto: the combined pipeline. Fast tier by default; models only on the pages that need them."""
import time

from .. import acroform, fasttier, pagecheck
from ..geometry import contained, from_spec_box
from ..spec import block, document, page_entry, renumber
from . import forms, layout, ocr, vision
from .common import text_layer
from .tables import table_block

LOW_CONF = 0.6


def fast_pages(ctx):
    """{page: [blocks]} and the fast result (or None when we fell back to PDFium)."""
    fast, why = fasttier.from_gateway(ctx.name, ctx.doc.data)
    if fast is None:
        ctx.notes.append(f"{why}; used the PDFium-only text pass as the fast tier")
        return {p.no: fasttier.pdfium_blocks(p) for p in ctx.doc.pages}, None
    by = {p.no: [] for p in ctx.doc.pages}
    for b in fast.get("blocks", []):
        b = dict(b, engine=b.get("engine") or "fast")
        by.setdefault(b["page"], []).append(b)
    for bl in by.values():
        bl.sort(key=lambda b: b["order"])
        for k, b in enumerate(bl):
            b["order"] = k
    return by, fast


def page_conf(fast, page_no, blocks):
    pg = next((p for p in (fast or {}).get("pages", []) if p.get("page") == page_no), None)
    if pg and isinstance(pg.get("confidence"), (int, float)):
        return pg["confidence"]
    vals = [b["confidence"] for b in blocks if isinstance(b.get("confidence"), (int, float))]
    return sum(vals) / len(vals) if vals else None


def box_pt(page, b):
    return from_spec_box(b["box"], page.width, page.height) if b.get("box") else None


def scan_route(ctx, p):
    lines = ocr.page_lines(ctx, p)
    _, dets = layout.detect(ctx, p, "heron")
    bl = layout.page_blocks(ctx, p, dets, "ocr-rapid", set(), ocr_lines=lines)
    bl = [b for b in bl if b["text"] or b["type"] in ("figure", "table")]
    rest = [ln for ln in lines if not ln.get("used")]
    for ln in rest:  # OCR lines no layout box caught
        bl.append(block(p, "paragraph", ln["text"], ln["box"], "ocr-rapid", len(bl), ln["score"]))
    conf = sum(l["score"] for l in lines) / len(lines) if lines else 0.0
    return bl, "scan: ocr-rapid + layout-heron", "ocr", conf


def table_route(ctx, p, blocks):
    """Replace fast table blocks (or heron-found table regions) with SLANet cell grids."""
    tbl = [b for b in blocks if b["type"] == "table" and b.get("box")]
    regions = [(box_pt(p, b), b.get("confidence")) for b in tbl]
    src = tbl[0].get("engine", "fast") if tbl else "fast"
    if not regions:
        _, dets = layout.detect(ctx, p, "heron")
        regions = [(d["box"], d["score"]) for d in dets if d["type"] == "table"]
        src = "layout-heron"
    if not regions:
        return blocks, None
    taken, out, used = set(), [], set()
    for b in blocks:
        bp = box_pt(p, b)
        hit = next((k for k, (r, _) in enumerate(regions) if bp and contained(bp, r) > 0.5), None)
        if hit is None:
            out.append(b)
        elif hit not in used:
            used.add(hit)
            out.append(table_block(ctx, p, {"box": regions[hit][0], "score": regions[hit][1]}, taken, b["order"]))
    for k, (r, s) in enumerate(regions):
        if k not in used:
            out.append(table_block(ctx, p, {"box": r, "score": s}, taken, len(out) + 1000))
    return out, f"table: table-slanet on {len(regions)} region(s) from {src}"


def route_page(ctx, p, fast_blocks, chk, conf):
    """Returns (blocks, route, page engine, textLayer, confidence)."""
    if chk.get("likelyScan"):
        bl, route, tl, c = scan_route(ctx, p)
        return bl, route, "ocr-rapid", tl, c
    blocks, parts, engine = fast_blocks, [], "fast"
    multi = chk.get("columns", 1) >= 2 and not chk.get("likelyTable")  # table gaps look like gutters
    if multi or (conf is not None and conf < LOW_CONF) or not fast_blocks:
        _, dets = layout.detect(ctx, p, "heron")
        blocks = layout.page_blocks(ctx, p, dets, "layout-heron", set(), with_cells=False)
        why = f"complex layout ({chk.get('columns')} columns)" if multi else "low fast confidence"
        parts.append(f"{why}: layout-heron + order-xycut"); engine = "layout-heron"
    if chk.get("likelyTable") or any(b["type"] == "table" for b in blocks):
        blocks, r = table_route(ctx, p, blocks)
        if r:
            parts.append(r)
    if chk.get("likelyForm") and not chk.get("widgets"):
        dets = forms.page_dets(ctx, p)
        blocks = blocks + [dict(b, order=b["order"] + 10000) for b in forms.page_blocks(p, dets, set())]
        parts.append(f"form without AcroForm: + forms-ffdetr ({len(dets)} field(s))")
    if chk.get("widgets"):
        parts.append(f"AcroForm with {chk['widgets']} widget(s): fast reads the real fields")
    return blocks, "; ".join(parts) or "simple: fast", engine, text_layer(p), conf


def run(ctx):
    t0 = time.perf_counter()
    with ctx.timed("fast"):
        by_page, fast = fast_pages(ctx)
    ctx.use("fast")
    ctx.extra["auto"] = {"fastSource": "gateway" if fast else "pdfium-fallback", "pageChecks": []}
    fields, _ = acroform.widgets(ctx.doc.data)
    fast_checks = pagecheck.from_fast(fast)
    want_vision = ctx.params.get("vision") in ("1", "true", "always")
    always = ctx.params.get("vision") == "always"  # demo/test switch: vision on every page
    pages, blocks = [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        n_w = sum(1 for f in fields if f["page"] == p.no)
        chk = pagecheck.compute(p, n_w)
        if fast_checks and p.no in fast_checks:  # fast's flags win; columns takes the larger count
            cols = max(chk["columns"], fast_checks[p.no].get("columns", 1))
            chk = {**chk, **fast_checks[p.no], "widgets": n_w, "columns": cols, "source": "fast+engine"}
        ctx.extra["auto"]["pageChecks"].append(chk)
        conf = page_conf(fast, p.no, by_page.get(p.no, []))
        bl, route, engine, tl, conf = route_page(ctx, p, by_page.get(p.no, []), chk, conf)
        if want_vision and (always or not bl or (conf is not None and conf < LOW_CONF)):
            bl, route, engine = vision_page(ctx, p, bl, route, engine)
        for k, b in enumerate(sorted(bl, key=lambda b: b["order"])):
            b["order"] = k
        blocks += bl
        pages.append(page_entry(p, engine, tl, route=route, ms=round((time.perf_counter() - ts) * 1000, 1),
                                confidence=None if conf is None else round(min(1, max(0, conf)), 4)))
    renumber(blocks)
    ctx.compare["routes"] = {str(pg["page"]): pg["route"] for pg in pages}
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run(
        "auto", (time.perf_counter() - t0) * 1000, perPageMs={str(pg["page"]): pg["ms"] for pg in pages}),
        ctx.extra, facts=(fast or {}).get("facts"), fields=(fast or {}).get("fields"))


def vision_page(ctx, p, bl, route, engine):
    be = vision.backend(ctx)
    if be is None:
        ctx.notes.append(f"page {p.no}: vision requested but no backend is configured")
        return bl, route, engine
    try:
        if be == "openai":
            vb = vision.openai_page(ctx, p)
        else:
            vb = [b for b in vision.granite_pages(ctx, p.no, p.no)[0]["blocks"] if b["page"] == p.no]
    except Exception as e:
        ctx.notes.append(f"page {p.no}: vision failed: {e}")
        return bl, route, engine
    for b in vb:
        b["id"] = ""
    return vb, f"{route}; then vision ({be})", "vision"
