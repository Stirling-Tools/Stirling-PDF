"""tables mode: layout model finds tables, SLANet_plus gives the grid, PDFium fills cell text."""
import time

from ..config import SCALE
from ..geometry import to_spec_box, union
from ..models.slanet import slanet, to_cells
from ..pdfdoc import render_text, take
from ..spec import block, document, page_entry, renumber
from .common import text_layer

PAD_PT = 6


def table_block(ctx, page, det, taken, local_order, engine="table-slanet"):
    """One table block with cells; whole words go to the cell holding their centre (or the nearest)."""
    W, H = page.width, page.height
    img = page.render(SCALE)
    cb = [max(0, det["box"][0] - PAD_PT), max(0, det["box"][1] - PAD_PT), min(W, det["box"][2] + PAD_PT),
          min(H, det["box"][3] + PAD_PT)]
    crop = img.crop([int(v * SCALE) for v in cb])
    ctx.use("table-slanet")
    with ctx.timed("table-slanet"):
        tokens, boxes = slanet().run(crop)
    chars = page.chars()
    cells, got = [], []
    for c in to_cells(tokens, boxes):
        cell = {"row": c["row"], "col": c["col"], "rowSpan": c["rowSpan"], "colSpan": c["colSpan"],
                "header": c["header"], "text": ""}
        pt = None
        if c["px"]:
            pt = [cb[0] + c["px"][0] / SCALE, cb[1] + c["px"][1] / SCALE, cb[0] + c["px"][2] / SCALE,
                  cb[1] + c["px"][3] / SCALE]
            pt = [min(max(v, 0), lim) for v, lim in zip(pt, (W, H, W, H))]
            cell["box"] = to_spec_box(pt, W, H)
        cells.append(cell); got.append((pt, []))
    for word in words(chars, take(chars, det["box"], taken, pad=2, mark=False)):
        k = best_cell(word_box(chars, word), [g[0] for g in got])
        if k is not None:
            got[k][1].extend(word); taken.update(word)
    for cell, (_, ids) in zip(cells, got):
        cell["text"] = render_text(chars, ids)
    leftover = render_text(chars, take(chars, det["box"], taken, mark=True))
    if leftover:
        ctx.notes.append(f"page {page.no}: table text outside every SLANet cell: {leftover[:80]}")
    rows = {}
    for c in cells:
        rows.setdefault(c["row"], []).append(c["text"])
    text = "\n".join(" | ".join(v) for _, v in sorted(rows.items()))
    return block(page, "table", text, det["box"], engine, local_order, det.get("score"), cells=cells)


def words(chars, idxs):
    """Group char indices into words: a break at any gap in content-stream order."""
    out, cur = [], []
    for i in sorted(idxs):
        if cur and i != cur[-1] + 1:
            out.append(cur); cur = []
        cur.append(i)
    return out + ([cur] if cur else [])


def word_box(chars, word):
    return union([chars[i].box for i in word])


def best_cell(wb, cell_boxes, pad=6):
    """Cell holding the word centre, else the nearest cell within pad points."""
    cx, cy = (wb[0] + wb[2]) / 2, (wb[1] + wb[3]) / 2
    best, dist = None, pad
    for k, b in enumerate(cell_boxes):
        if b is None:
            continue
        d = max(b[0] - cx, 0, cx - b[2]) + max(b[1] - cy, 0, cy - b[3])
        if d == 0:
            return k
        if d < dist:
            best, dist = k, d
    return best


def run(ctx):
    from .layout import detect, order_dets
    t0 = time.perf_counter()
    model = ctx.params.get("layoutModel", "heron")
    pages, blocks = [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        m, dets = detect(ctx, p, model)
        tables = [d for d in order_dets(p, dets) if d["type"] == "table"]
        taken = set()
        blocks += [table_block(ctx, p, d, taken, k) for k, d in enumerate(tables)]
        route = f"solo: {m.engine} found {len(tables)} table(s) + table-slanet"
        pages.append(page_entry(p, "table-slanet", text_layer(p), ms=round((time.perf_counter() - ts) * 1000, 1),
                                route=route))
    if not blocks:
        ctx.notes.append("no table regions found by the layout model")
    renumber(blocks)
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run("tables", (time.perf_counter() - t0) * 1000))
