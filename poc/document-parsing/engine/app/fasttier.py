"""Fast tier for auto: the gateway's TS parser, or a PDFium-only text pass when it is unreachable."""
import httpx

from .config import FAST_TIMEOUT, GATEWAY_URL
from .geometry import union
from .spec import block
from .textmatch import tokens


def from_gateway(name, data):
    """(fast result, None) or (None, reason)."""
    try:
        r = httpx.post(f"{GATEWAY_URL}/internal/fast", files={"file": (name, data, "application/pdf")},
                       timeout=httpx.Timeout(FAST_TIMEOUT, connect=3.0))
    except httpx.HTTPError as e:
        return None, f"gateway fast tier unreachable at {GATEWAY_URL}: {type(e).__name__}"
    if r.status_code != 200:
        return None, f"gateway fast tier answered {r.status_code}"
    try:
        return r.json(), None
    except ValueError:
        return None, "gateway fast tier returned non-JSON"


def pdfium_blocks(page):
    """Words to lines (same baseline band), lines to paragraphs (small vertical gap)."""
    words = tokens(page.chars())
    lines = []
    for w in sorted(words, key=lambda w: (w["box"][1], w["box"][0])):
        h = w["box"][3] - w["box"][1]
        for ln in lines:
            if abs(ln["y"] - (w["box"][1] + w["box"][3]) / 2) < max(2.0, h * 0.5) and w["box"][0] - ln["box"][2] < 3 * max(h, 4):
                ln["words"].append(w); ln["box"] = union([ln["box"], w["box"]]); break
        else:
            lines.append({"y": (w["box"][1] + w["box"][3]) / 2, "box": list(w["box"]), "words": [w]})
    lines.sort(key=lambda l: (l["box"][1], l["box"][0]))
    paras = []
    for ln in lines:
        h = ln["box"][3] - ln["box"][1]
        p = paras[-1] if paras else None
        if p and 0 <= ln["box"][1] - p["box"][3] < 0.8 * h and min(ln["box"][2], p["box"][2]) > max(ln["box"][0], p["box"][0]):
            p["lines"].append(ln); p["box"] = union([p["box"], ln["box"]])
        else:
            paras.append({"box": list(ln["box"]), "lines": [ln]})
    return [block(page, "paragraph", " ".join(" ".join(w["text"] for w in sorted(l["words"], key=lambda w: w["box"][0]))
                                             for l in p["lines"]), p["box"], "fast", k, None)
            for k, p in enumerate(paras)]
