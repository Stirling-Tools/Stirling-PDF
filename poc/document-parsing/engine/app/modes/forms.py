"""forms mode: FFDetr detections plus the PDF's real AcroForm widgets for comparison."""
import time

from .. import acroform
from ..models.ffdetr import ffdetr, render_scale
from ..pdfdoc import text_in
from ..spec import block, document, page_entry, renumber
from .common import text_layer

TYPES = {"text": "form_field", "checkbox": "checkbox", "signature": "signature"}


def page_dets(ctx, page):
    ctx.use("forms-ffdetr")
    s = render_scale(page)
    with ctx.timed("forms-ffdetr"):
        return ffdetr().detect(page.render(s), s)


def page_blocks(page, dets, taken):
    dets = sorted(dets, key=lambda d: (round(d["box"][1] / 6), d["box"][0]))
    return [block(page, TYPES[d["kind"]], text_in(page.chars(), d["box"], taken), d["box"], "forms-ffdetr", k,
                  d["score"]) for k, d in enumerate(dets)]


def run(ctx):
    t0 = time.perf_counter()
    pages, blocks, by_page = [], [], {}
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        dets = page_dets(ctx, p)
        by_page[p.no] = dets
        blocks += page_blocks(p, dets, set())
        pages.append(page_entry(p, "forms-ffdetr", text_layer(p), ms=round((time.perf_counter() - ts) * 1000, 1),
                                route=f"solo: forms-ffdetr, {len(dets)} field(s)"))
    renumber(blocks)
    fields, err = acroform.widgets(ctx.doc.data)
    if err:
        ctx.notes.append(err)
    ctx.compare = {"acroform": {"fields": [{k: v for k, v in f.items() if k != "_pt"} for f in fields],
                                **acroform.compare(by_page, fields)}}
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run("forms", (time.perf_counter() - t0) * 1000))
