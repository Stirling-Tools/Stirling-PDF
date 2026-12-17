"""Redaction by rasterising: every page becomes an image with black boxes, so no text survives."""
import io
import time

from PIL import ImageDraw

from ..pdfdoc import Doc

DPI = 150
PAD = 1.5  # points around each matched span


def _line_boxes(chars):
    """Union chars into one box per text line (points, top-left); punctuation joins by its centre."""
    boxes = []
    for c in chars:
        x0, y0, x1, y1 = c.box
        b = boxes[-1] if boxes else None
        if b and b[1] - 1 <= c.cy <= b[3] + 1 and x0 >= b[0] - 1:
            boxes[-1] = [min(b[0], x0), min(b[1], y0), max(b[2], x1), max(b[3], y1)]
        else:
            boxes.append([x0, y0, x1, y1])
    return boxes


def find_spans(page, text):
    """Every case-insensitive match of text on the page, as line boxes from PDFium char boxes."""
    chars = page.chars()
    found = []
    tp = page.raw.get_textpage()
    searcher = tp.search(text, match_case=False)
    while (m := searcher.get_next()) is not None:
        idx, count = m
        hit = [c for c in chars[idx:idx + count] if c.ch.strip()]
        if hit:
            found += _line_boxes(hit)
    return found


def redact(data, targets):
    """targets: [{page, text}]. Returns (image-only PDF bytes, report)."""
    t = time.perf_counter()
    doc = Doc(data)
    hits, missed, images = [], [], []
    by_page = {}
    for tg in targets:
        by_page.setdefault(int(tg["page"]), []).append(str(tg["text"]))
    for p in doc.pages:
        scale = DPI / 72
        img = p.render(scale).copy()
        draw = ImageDraw.Draw(img)
        for text in by_page.get(p.no, []):
            boxes = find_spans(p, text) if text.strip() else []
            if not boxes:
                missed.append({"page": p.no, "text": text})
            for b in boxes:
                draw.rectangle([(b[0] - PAD) * scale, (b[1] - PAD) * scale, (b[2] + PAD) * scale, (b[3] + PAD) * scale], fill="black")
                hits.append({"page": p.no, "text": text, "box": {"left": b[0] / p.width, "top": b[1] / p.height,
                                                                "width": (b[2] - b[0]) / p.width, "height": (b[3] - b[1]) / p.height}})
        images.append(img)
    buf = io.BytesIO()
    images[0].save(buf, "PDF", save_all=True, append_images=images[1:], resolution=DPI)
    return buf.getvalue(), {"hits": hits, "missed": missed, "dpi": DPI, "ms": round((time.perf_counter() - t) * 1000, 1)}
