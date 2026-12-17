"""Searchable PDF: OCR pages that have no text layer and write the words back as invisible text."""
import time

from ..config import SCALE
from ..models import ocr as rapid
from ..pdfdoc import Doc
from .textlayer import add_text_layers


def ocr_lines(page):
    """One run per OCR line: its own spaces survive extraction, unlike per-word runs."""
    return [{"text": ln["text"], "box": ln["box"]} for ln in rapid.lines(page.render(SCALE), SCALE)]


def make_searchable(data, force=False):
    t = time.perf_counter()
    doc = Doc(data)
    layers, report = {}, []
    for p in doc.pages:
        native = sum(1 for c in p.chars() if c.ch.strip())
        if native and not force:
            report.append({"page": p.no, "action": "kept", "nativeChars": native})
            continue
        words = ocr_lines(p)
        layers[p.no] = words
        report.append({"page": p.no, "action": "ocr", "nativeChars": native, "lines": len(words),
                       "chars": sum(len(w["text"]) for w in words)})
    out = add_text_layers(data, layers) if layers else data
    return out, {"pages": report, "ms": round((time.perf_counter() - t) * 1000, 1)}
