"""Invisible (render mode 3) text overlays written with pypdf, which is already in the image."""
import io

from pypdf import PageObject, PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

AVG_EM = 0.5  # Helvetica average glyph width in em; good enough to size invisible words


def _escape(text):
    safe = text.encode("cp1252", "replace").decode("cp1252")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def overlay_ops(runs, page_h):
    """runs: [{text, box: [x0, y0, x1, y1] in points, top-left}] -> content stream bytes."""
    ops = ["BT", "3 Tr"]
    for w in runs:
        x0, y0, x1, y1 = w["box"]
        text = w["text"].strip()
        if not text or x1 <= x0 or y1 <= y0:
            continue
        size = max(1.0, (y1 - y0) * 0.9)
        tz = 100 * (x1 - x0) / max(1.0, len(text) * AVG_EM * size)
        base = page_h - y1 + (y1 - y0) * 0.2
        ops.append(f"/FOCR {size:.2f} Tf {tz:.1f} Tz 1 0 0 1 {x0:.2f} {base:.2f} Tm ({_escape(text)}) Tj")
    ops.append("ET")
    return "\n".join(ops).encode("cp1252", "replace")


def add_text_layers(data, layers):
    """layers: {page_no: [runs]}. Returns new PDF bytes with an invisible layer on those pages."""
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica"),
                             NameObject("/Encoding"): NameObject("/WinAnsiEncoding")})
    for no, runs in layers.items():
        page = writer.pages[no - 1]
        w, h = float(page.mediabox.width), float(page.mediabox.height)
        over = PageObject.create_blank_page(width=w, height=h)
        over[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/FOCR"): writer._add_object(font)})})
        stream = DecodedStreamObject()
        stream.set_data(overlay_ops(runs, h))
        over[NameObject("/Contents")] = writer._add_object(stream)
        page.merge_page(over)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()
