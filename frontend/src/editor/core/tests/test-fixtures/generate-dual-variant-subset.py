#!/usr/bin/env python3
"""One-off generator for `dual-variant-subset.pdf`.

Mirrors a Microsoft Word export: one typeface embedded twice, as a simple
WinAnsi TrueType subset that covers only the ASCII the document used, and as a
CID TrueType subset (Identity-H) that also carries the diacritics. The editor
flags a run as a subset font when the face's /BaseFont name matches
/^[A-Z]{6}\+/, and the PDF writer takes that name from the embedded font's
`name` table, so both subsets are renamed there.

Run with:  pip install pymupdf fonttools  &&  python generate-dual-variant-subset.py
Source font: @embedpdf/fonts-latin NotoSans-Regular.ttf (already a repo dep).
"""
import os
from fontTools.ttLib import TTFont
from fontTools.subset import Subsetter, Options
import pymupdf as fitz

HERE = os.path.dirname(os.path.abspath(__file__))
SRC_FONT = os.path.join(
    HERE,
    "../../../../../node_modules/@embedpdf/fonts-latin/fonts/NotoSans-Regular.ttf",
)
OUT = os.path.join(HERE, "dual-variant-subset.pdf")
TAG = "ABCDEE+"

ASCII_LINE = "Editing this run must fall back cleanly"
CID_LINE = "Diakritika: \u010d \u0161 \u017e"


def make_subset(tmp_path: str, chars: str) -> None:
    font = TTFont(SRC_FONT)
    opt = Options()
    opt.name_IDs = ["*"]
    ss = Subsetter(options=opt)
    ss.populate(text=chars)
    ss.subset(font)
    name = font["name"]
    for pid, eid, lid in [(3, 1, 0x409), (1, 0, 0)]:
        name.setName(TAG + "Calibri", 1, pid, eid, lid)  # family
        name.setName("Regular", 2, pid, eid, lid)  # subfamily
        name.setName(TAG + "Calibri", 4, pid, eid, lid)  # full
        name.setName(TAG + "Calibri", 6, pid, eid, lid)  # postscript
    font.save(tmp_path)
    font.close()


def main() -> None:
    simple_ttf = os.path.join(HERE, "_simple-subset.ttf")
    cid_ttf = os.path.join(HERE, "_cid-subset.ttf")
    make_subset(simple_ttf, ASCII_LINE)
    make_subset(cid_ttf, ASCII_LINE + CID_LINE)
    try:
        doc = fitz.open()
        page = doc.new_page(width=420, height=220)
        # set_simple=True -> simple (non-CID) TrueType with WinAnsiEncoding.
        page.insert_font(fontname="W", fontfile=simple_ttf, set_simple=True)
        # set_simple=False -> CID TrueType with Identity-H encoding.
        page.insert_font(fontname="C", fontfile=cid_ttf, set_simple=False)
        page.insert_text((36, 70), ASCII_LINE, fontname="W", fontsize=14)
        page.insert_text((36, 120), CID_LINE, fontname="C", fontsize=14)
        doc.save(OUT, garbage=4, deflate=True)
        doc.close()
        print(f"wrote {OUT} ({os.path.getsize(OUT)} bytes)")
        probe = fitz.open(OUT)
        for font in probe.get_page_fonts(0):
            print("font", font)
        probe.close()
    finally:
        for path in (simple_ttf, cid_ttf):
            if os.path.exists(path):
                os.remove(path)


if __name__ == "__main__":
    main()
