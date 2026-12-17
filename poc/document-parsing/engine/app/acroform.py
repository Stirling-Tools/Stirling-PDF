"""The PDF's real AcroForm widgets via pypdf: name, type, value, page, box (0-1 top-left)."""
import io

from pypdf import PdfReader
from pypdf.generic import ArrayObject

from .geometry import iou, to_spec_box


def _ft(field):
    f = field
    while f is not None:
        if "/FT" in f:
            return f["/FT"], int(f.get("/Ff", 0))
        f = f.get("/Parent")
        f = f.get_object() if f is not None else None
    return None, 0


def _name(field):
    parts, f = [], field
    while f is not None:
        if "/T" in f:
            parts.append(str(f["/T"]))
        f = f.get("/Parent")
        f = f.get_object() if f is not None else None
    return ".".join(reversed(parts))


def _value(field):
    f = field
    while f is not None:
        if "/V" in f:
            v = f["/V"]
            return [str(x) for x in v] if isinstance(v, ArrayObject) else str(v)
        f = f.get("/Parent")
        f = f.get_object() if f is not None else None
    return None


def kind(ft, flags):
    if ft == "/Btn":
        return "radio" if flags & (1 << 15) else "button" if flags & (1 << 16) else "checkbox"
    return {"/Tx": "text", "/Ch": "choice", "/Sig": "signature"}.get(ft, "unknown")


def widgets(data):
    try:
        reader = PdfReader(io.BytesIO(data))
    except Exception as e:
        return [], f"pypdf could not read the file: {e}"
    out = []
    for n, page in enumerate(reader.pages, start=1):
        box = page.mediabox; W, H = float(box.width), float(box.height); x0, y0 = float(box.left), float(box.bottom)
        for ref in page.get("/Annots") or []:
            a = ref.get_object()
            if a.get("/Subtype") != "/Widget" or "/Rect" not in a:
                continue
            l, b, r, t = [float(v) for v in a["/Rect"]]
            ft, flags = _ft(a)
            pt = [min(l, r) - x0, H - (max(b, t) - y0), max(l, r) - x0, H - (min(b, t) - y0)]
            out.append({"name": _name(a), "type": kind(ft, flags), "value": _value(a), "page": n,
                        "box": to_spec_box(pt, W, H), "_pt": pt})
    return out, None


def compare(dets_by_page, fields):
    """How many real widgets a detection overlaps (IoU > 0.3)."""
    hit = 0
    for f in fields:
        if any(iou(f["_pt"], d["box"]) > 0.3 for d in dets_by_page.get(f["page"], [])):
            hit += 1
    return {"widgets": len(fields), "detected": hit, "recall": round(hit / len(fields), 4) if fields else None}
