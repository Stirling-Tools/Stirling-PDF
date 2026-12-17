"""order mode: XY-cut over heron boxes vs PP-DocLayoutV2's order head, on the same block ids."""
import time
from itertools import combinations

from ..config import SCALE
from ..geometry import iou, to_spec_box
from ..models.layout import pp_v2
from ..spec import document, page_entry, renumber
from .common import text_layer
from .layout import detect, page_blocks


def match(heron_boxes, v2):
    """Best V2 det per heron box by IoU > 0.5, one-to-one, greedy by IoU."""
    pairs = sorted(((iou(h, d["box"]), i, j) for i, h in enumerate(heron_boxes) for j, d in enumerate(v2)), reverse=True)
    hm, used = {}, set()
    for v, i, j in pairs:
        if v <= 0.5:
            break
        if i not in hm and j not in used:
            hm[i] = j; used.add(j)
    return hm


def pair_counts(a, b):
    """(agreeing pairs, pairs) over blocks present in both page-level lists."""
    common = [x for x in a if x in set(b)]
    pos = {x: k for k, x in enumerate(b)}
    pairs = list(combinations(common, 2))
    return sum(1 for x, y in pairs if pos[x] < pos[y]), len(pairs)


def run(ctx):
    t0 = time.perf_counter()
    pages, blocks, v2_extra, per_page = [], [], [], []
    for p in ctx.doc.pages:
        ts = time.perf_counter()
        _, dets = detect(ctx, p, "heron")
        bl = page_blocks(ctx, p, dets, "order-xycut", set())
        ctx.use("order-pp")
        with ctx.timed("order-pp"):
            v2 = pp_v2().detect(p.render(SCALE), SCALE)
        per_page.append((p, bl, v2))
        blocks += bl
        pages.append(page_entry(p, "order-xycut", text_layer(p), ms=round((time.perf_counter() - ts) * 1000, 1),
                                route="solo: layout-heron boxes, order-xycut vs order-pp"))
    renumber(blocks)
    xy, pp, unmatched, agree, total = [], [], 0, 0, 0
    for p, bl, v2 in per_page:
        hb = [[b["box"]["left"] * p.width, b["box"]["top"] * p.height, (b["box"]["left"] + b["box"]["width"]) * p.width,
               (b["box"]["top"] + b["box"]["height"]) * p.height] for b in bl]
        hm = match(hb, v2)
        inv = {j: i for i, j in hm.items()}
        xy += [b["id"] for b in bl]
        page_pp = [bl[inv[j]]["id"] for j in range(len(v2)) if j in inv]
        a, n = pair_counts([b["id"] for i, b in enumerate(bl) if i in hm], page_pp)  # matched, same page only
        agree += a; total += n
        pp += page_pp + [b["id"] for i, b in enumerate(bl) if i not in hm]  # unmatched heron blocks go last
        unmatched += len(bl) - len(hm)
        v2_extra += [{"page": p.no, "rank": d["rank"], "label": d["label"], "score": round(d["score"], 4),
                      "box": to_spec_box(d["box"], p.width, p.height), "block": bl[inv[j]]["id"] if j in inv else None}
                     for j, d in enumerate(v2)]
    if unmatched:
        ctx.notes.append(f"{unmatched} heron block(s) had no PP-DocLayoutV2 box at IoU>0.5; placed last in order-pp")
    ctx.compare = {"orders": {"order-xycut": xy, "order-pp": pp},
                   "agreement": round(agree / total, 4) if total else None, "pairs": total, "unmatched": unmatched}
    ctx.extra["order-pp"] = {"boxes": v2_extra}
    if ctx.params.get("orderBy") == "pp":
        rank = {bid: k for k, bid in enumerate(pp)}
        for b in blocks:
            b["order"] = rank[b["id"]]
        blocks.sort(key=lambda b: b["order"])
    return document(ctx.name, len(ctx.doc), pages, blocks, ctx.run("order", (time.perf_counter() - t0) * 1000),
                    ctx.extra)
