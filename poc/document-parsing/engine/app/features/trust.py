"""Trust facts PDF.js does not expose: font ToUnicode maps, attachment bytes, signature values."""
import io
import xml.etree.ElementTree as ET

from pypdf import PdfReader
from pypdf.generic import IndirectObject

PREVIEW = 4000


def _o(x):
    return x.get_object() if isinstance(x, IndirectObject) else x


STANDARD = {"/WinAnsiEncoding", "/MacRomanEncoding", "/StandardEncoding", "/PDFDocEncoding"}


def _unicode(f):
    """Where text extraction gets Unicode from: a ToUnicode map, a standard encoding, or nowhere."""
    if "/ToUnicode" in f:
        return "tounicode"
    enc = _o(f.get("/Encoding"))
    base = enc.get("/BaseEncoding") if hasattr(enc, "get") else enc
    if f.get("/Subtype") != "/Type0" and (str(base) in STANDARD or enc is None):
        return "standard"
    return "missing"


def _fonts(resources, seen, out, page_no, depth=0):
    resources = _o(resources) or {}
    for name, ref in (_o(resources.get("/Font")) or {}).items():
        key = getattr(ref, "idnum", None) or (page_no, name)
        if key in seen:
            continue
        seen.add(key)
        f = _o(ref)
        desc = _o(f.get("/FontDescriptor")) or {}
        if not desc and f.get("/DescendantFonts"):
            desc = _o(_o(_o(f["/DescendantFonts"])[0]).get("/FontDescriptor")) or {}
        out.append({"page": page_no, "name": str(f.get("/BaseFont", name))[1:], "subtype": str(f.get("/Subtype", ""))[1:],
                    "toUnicode": "/ToUnicode" in f, "unicode": _unicode(f), "embedded": any(k in desc for k in ("/FontFile", "/FontFile2", "/FontFile3")),
                    "encoding": str(_o(f.get("/Encoding")) or "")[:40]})
    if depth < 2:
        for x in (_o(resources.get("/XObject")) or {}).values():
            x = _o(x)
            if x.get("/Subtype") == "/Form" and "/Resources" in x:
                _fonts(x["/Resources"], seen, out, page_no, depth + 1)


def _attachment(name, data):
    item = {"name": name, "size": len(data)}
    try:
        root = ET.fromstring(data)
        item["kind"] = "xml"
        item["root"] = root.tag.split("}")[-1]
        item["preview"] = data.decode("utf-8", "replace")[:PREVIEW]
    except ET.ParseError:
        item["kind"] = "binary"
    return item


def _signatures(reader):
    out = []
    for name, f in (reader.get_fields() or {}).items():
        if f.get("/FT") != "/Sig":
            continue
        v = _o(f.get("/V"))
        item = {"name": name, "signed": v is not None}
        if v is not None:
            item.update({"filter": str(v.get("/SubFilter", ""))[1:], "signer": str(v.get("/Name", "")),
                         "when": str(v.get("/M", ""))})
        out.append(item)
    return out


def trust(data):
    reader = PdfReader(io.BytesIO(data))
    fonts, seen = [], set()
    for i, page in enumerate(reader.pages, 1):
        _fonts(page.get("/Resources"), seen, fonts, i)
    atts = [_attachment(n, blobs[0]) for n, blobs in reader.attachments.items() if blobs]
    return {"fonts": fonts, "attachments": atts, "signatures": _signatures(reader),
            "encrypted": reader.is_encrypted, "pages": len(reader.pages)}
