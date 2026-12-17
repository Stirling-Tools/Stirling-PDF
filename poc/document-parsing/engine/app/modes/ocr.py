"""ocr mode: RapidOCR on the rendered page; one block per line, lines grouped into paragraphs."""
import time

from ..config import SCALE
from ..geometry import to_spec_box
from ..models import ocr as rapid
from ..spec import block, document, page_entry, renumber


def page_lines(ctx, page):
    ctx.use("ocr-rapid")
    with ctx.timed("ocr-rapid"):
        lines = rapid.lines(page.render(SCALE), SCALE)
    lines.sort(key=lambda l: (round(l["box"][1] / 4), l["box"][0]))
    return lines


def paragraphs(lines):
    """Group line indices: next line starts close below and overlaps horizontally."""
    groups = []
    for i, ln in enumerate(lines):
        if groups:
            prev = lines[groups[-1][-1]]
            h = prev["box"][3] - prev["box"][1]
            gap = ln["box"][1] - prev["box"][3]
            overlap = min(ln["box"][2], prev["box"][2]) - max(ln["box"][0], prev["box"][0])
            if -0.5 * h <= gap <= 0.9 * h and overlap > 0:
                groups[-1].append(i); continue
        groups.append([i])
    return groups


def run(ctx):
    t0 = time.perf_counter()
    pages, blocks, extra = [], [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        lines = page_lines(ctx, p)
        bl = [block(p, "paragraph", ln["text"], ln["box"], "ocr-rapid", k, ln["score"]) for k, ln in enumerate(lines)]
        blocks += bl
        extra.append({"page": p.no, "paragraphs": paragraphs(lines), "lines": bl, "words": [
            [{"text": w["text"], "box": to_spec_box(w["box"], p.width, p.height)} for w in ln["words"]] for ln in lines]})
        conf = sum(l["score"] for l in lines) / len(lines) if lines else None
        pages.append(page_entry(p, "ocr-rapid", "ocr", ms=round((time.perf_counter() - ts) * 1000, 1),
                                route="solo: ocr-rapid on the rendered page", confidence=conf and round(conf, 4)))
    renumber(blocks)
    for e in extra:  # paragraphs as block ids once ids exist
        e["paragraphs"] = [[e["lines"][i]["id"] for i in g] for g in e["paragraphs"]]
        del e["lines"]
    ctx.extra["ocr-rapid"] = {"pages": extra}
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run("ocr", (time.perf_counter() - t0) * 1000), ctx.extra)
