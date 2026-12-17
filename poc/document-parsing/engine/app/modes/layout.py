"""layout mode: layout model boxes, PDFium text inside each, XY-cut order."""
import time

from ..config import SCALE
from ..geometry import area
from ..models import layout as L
from ..pdfdoc import text_in
from ..spec import block, document, page_entry, renumber
from ..xycut import xy_cut
from .common import text_layer
from .tables import table_block


def detect(ctx, page, model):
    m = L.get(model)
    ctx.use(m.engine)
    with ctx.timed(m.engine):
        return m, m.detect(page.render(SCALE), SCALE)


def order_dets(page, dets):
    """XY-cut over detections; returns dets in reading order."""
    idx = xy_cut([d["box"] for d in dets], [d["type"] for d in dets], page.width, page.height)
    return [dets[i] for i in idx]


def page_blocks(ctx, page, dets, engine, taken, with_cells=False, ocr_lines=None):
    """Blocks in XY-cut order. Tables claim chars first; ocr_lines fills text on scans."""
    ordered = order_dets(page, dets)
    ctx.use("order-xycut")
    chars = page.chars()
    out = [None] * len(ordered)
    # Tables claim chars first, then smaller boxes before the larger ones that may contain them.
    first = sorted(range(len(ordered)), key=lambda k: (ordered[k]["type"] != "table", area(ordered[k]["box"])))
    for k in first:
        d = ordered[k]
        if d["type"] == "table" and with_cells:
            out[k] = table_block(ctx, page, d, taken, k, engine)
            continue
        txt = lines_in(ocr_lines, d["box"]) if ocr_lines is not None else text_in(chars, d["box"], taken)
        out[k] = block(page, d["type"], txt, d["box"], engine, k, d["score"])
    return out


def lines_in(lines, box):
    """OCR lines whose centre falls in box, joined top to bottom; each line is used once."""
    got = []
    for ln in lines:
        if ln.get("used"):
            continue
        cx = (ln["box"][0] + ln["box"][2]) / 2; cy = (ln["box"][1] + ln["box"][3]) / 2
        if box[0] <= cx <= box[2] and box[1] <= cy <= box[3]:
            ln["used"] = True; got.append(ln)
    got.sort(key=lambda l: (round(l["box"][1] / 4), l["box"][0]))
    return " ".join(l["text"] for l in got)


def run(ctx):
    t0 = time.perf_counter()
    model = ctx.params.get("layoutModel", "heron")
    eng = L.get(model).engine
    pages, blocks, labels = [], [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        m, dets = detect(ctx, p, model)
        bl = page_blocks(ctx, p, dets, m.engine, set())
        labels += [{"page": p.no, "label": d["label"], "score": round(d["score"], 4)} for d in order_dets(p, dets)]
        blocks += bl
        pages.append(page_entry(p, m.engine, text_layer(p), ms=round((time.perf_counter() - ts) * 1000, 1),
                                route=f"solo: {m.engine} + order-xycut"))
    renumber(blocks)
    for b, lab in zip(blocks, labels):
        lab["block"] = b["id"]
    ctx.extra[eng] = {"rawLabels": labels}
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run("layout", (time.perf_counter() - t0) * 1000,
                    layoutModel=model), ctx.extra)
