#!/usr/bin/env python3
"""Rebuild the merged Droid CJK fallback from its pinned upstream sources.

The bundled face starts from PDFium's Apache-2.0 `DroidSansFallbackFull.ttf`
and adds every codepoint missing from it that the SIL-OFL Noto Sans CJK or
Noto Serif CJK faces cover. Outlines are converted from cubic CFF curves to
quadratic TrueType curves at Droid's 256-unit em square, with the naming,
vertical metrics and post table (glyph names) kept valid for PDFBox and
FreeType.

Pinned inputs (SHA-256 checked before reading):
  DroidSansFallbackFull.ttf
    bb3370c999d2186b9d1c8e3f202e4e89bf700ab2b7eeb85f044067d22fae12c1
    JPDFium native/pdfium-src/pdfium testing/resources/fonts/
  fonts-noto-cjk 1:20230817+repack1-3 (Ubuntu noble)
    NotoSansCJK-Regular.ttc
      b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a
    NotoSerifCJK-Regular.ttc
      93069d8e9e45d515cc421c971a79e6a5777704b348e36a9ef86578bf58adef77

Generate with the engine environment, which carries fontTools:

    uv run --project engine --locked --group tools python scripts/build_droid_cjk_fallback.py \
      --droid ../JPDFium/native/pdfium-src/pdfium/testing/resources/fonts/DroidSansFallbackFull.ttf \
      --noto-sans /path/NotoSansCJK-Regular.ttc \
      --noto-serif /path/NotoSerifCJK-Regular.ttc

The two TTCs come from the pre-slim base image or the pinned Ubuntu package:

    docker run --rm -v "$PWD:/out" stirlingtools/stirling-pdf-base:1.2.0 \
      cp /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc \
         /usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc /out/
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from pathlib import Path

from fontTools.misc.roundTools import otRound
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO_ROOT / "app/core/src/main/resources/static/fonts/DroidSansFallbackFull.ttf"
DEFAULT_DROID = REPO_ROOT.parent / "JPDFium/native/pdfium-src/pdfium/testing/resources/fonts/DroidSansFallbackFull.ttf"

SOURCE_HASHES = {
    "droid": "bb3370c999d2186b9d1c8e3f202e4e89bf700ab2b7eeb85f044067d22fae12c1",
    "noto_sans": "b76b0433203017ca80401b2ee0dd69350349871c4b19d504c34dbdd80541690a",
    "noto_serif": "93069d8e9e45d515cc421c971a79e6a5777704b348e36a9ef86578bf58adef77",
}

# 2026-01-01T00:00:00Z in TrueType seconds since 1904; keeps rebuilds reproducible.
FIXED_TIMESTAMP = 3852230400

COPYRIGHT = (
    "Copyright (C) 2008 The Android Open Source Project; includes glyphs from "
    "Noto Sans CJK and Noto Serif CJK (c) 2014-2023 Adobe, SIL Open Font License 1.1"
)
NAMES = {
    0: COPYRIGHT,
    1: "Droid Sans Fallback Full",
    2: "Regular",
    3: "DroidSansFallbackFull;2.56;Stirling",
    4: "Droid Sans Fallback Full",
    5: "Version 2.56",
    6: "DroidSansFallbackFull",
    13: "SIL Open Font License 1.1",
    14: "https://openfontlicense.org",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def check_hash(label: str, path: Path, expected: str, enabled: bool) -> None:
    if not enabled:
        return
    actual = sha256(path)
    if actual != expected:
        raise SystemExit(f"{label} hash mismatch for {path}:\n  expected {expected}\n  actual   {actual}")


def glyph_name(codepoint: int) -> str:
    if codepoint <= 0xFFFF:
        return f"uni{codepoint:04X}"
    return f"u{codepoint:05X}"


def add_missing_glyphs(base: TTFont, sans: TTFont, serif: TTFont) -> tuple[int, int]:
    base_cmap = dict(base.getBestCmap())
    sans_cmap = sans.getBestCmap()
    serif_cmap = serif.getBestCmap()
    wanted: list[tuple[int, TTFont, str]] = []
    for codepoint in sorted(set(sans_cmap) | set(serif_cmap)):
        if codepoint in base_cmap:
            continue
        if codepoint in sans_cmap:
            wanted.append((codepoint, sans, sans_cmap[codepoint]))
        else:
            wanted.append((codepoint, serif, serif_cmap[codepoint]))

    base_upem = base["head"].unitsPerEm
    if sans["head"].unitsPerEm != serif["head"].unitsPerEm:
        raise SystemExit("Noto Sans and Noto Serif CJK have different em squares")
    scale = base_upem / sans["head"].unitsPerEm
    if scale != 1:
        # Droid's em is 256 and Noto's is 1000; this is the only supported pair.
        if base_upem != 256 or sans["head"].unitsPerEm != 1000:
            raise SystemExit(f"unexpected em square ratio {base_upem}/{sans['head'].unitsPerEm}")

    order = list(base.getGlyphOrder())
    used = set(order)
    glyf = base["glyf"]
    hmtx = base["hmtx"]
    glyph_sets = {id(sans): sans.getGlyphSet(), id(serif): serif.getGlyphSet()}
    added: dict[int, str] = {}

    for codepoint, source, source_name in wanted:
        name = glyph_name(codepoint)
        if name in used:
            suffix = 1
            while f"{name}.{suffix}" in used:
                suffix += 1
            name = f"{name}.{suffix}"
        used.add(name)

        pen = TTGlyphPen(glyf)
        transform = TransformPen(Cu2QuPen(pen, max_err=1.0), (scale, 0, 0, scale, 0, 0))
        glyph_sets[id(source)][source_name].draw(transform)
        glyf[name] = pen.glyph()

        advance, left_side_bearing = source["hmtx"][source_name]
        hmtx.metrics[name] = (
            otRound(advance * scale),
            otRound(left_side_bearing * scale),
        )
        order.append(name)
        added[codepoint] = name

    base.setGlyphOrder(order)
    for table in base["cmap"].tables:
        if not table.isUnicode():
            continue
        for codepoint, name in added.items():
            if table.format == 4 and codepoint > 0xFFFF:
                continue
            if table.format in (4, 12, 13):
                table.cmap[codepoint] = name
    return len(wanted), len(added)


def apply_metadata(base: TTFont, sans: TTFont, scale: float) -> None:
    hhea = base["hhea"]
    hhea.ascent = otRound(sans["hhea"].ascent * scale)
    hhea.descent = otRound(sans["hhea"].descent * scale)
    hhea.lineGap = otRound(sans["hhea"].lineGap * scale)

    os2 = base["OS/2"]
    os2.sTypoAscender = otRound(sans["OS/2"].sTypoAscender * scale)
    os2.usWinAscent = hhea.ascent
    os2.usWinDescent = -hhea.descent
    os2.sxHeight = otRound(sans["OS/2"].sxHeight * scale)
    os2.sCapHeight = otRound(sans["OS/2"].sCapHeight * scale)
    os2.usMaxContext = 6
    os2.recalcUnicodeRanges(base)
    cmap_points = base.getBestCmap()
    os2.usFirstCharIndex = min(cmap_points)
    os2.usLastCharIndex = 0xFFFF if any(cp > 0xFFFF for cp in cmap_points) else max(cmap_points)

    name = base["name"]
    name.names = []
    for name_id, value in NAMES.items():
        name.setName(value, name_id, 3, 1, 0x409)
        if name_id <= 6:
            name.setName(value, name_id, 1, 0, 0)

    # Format 2 keeps glyph names readable to PDFBox; the inherited mapping
    # preserves Droid's empty names without expanding every synthesized name.
    base["post"].formatType = 2.0

    base["head"].created = FIXED_TIMESTAMP
    base["head"].modified = FIXED_TIMESTAMP


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument(
        "--droid",
        type=Path,
        default=DEFAULT_DROID if DEFAULT_DROID.is_file() else None,
        help="PDFium DroidSansFallbackFull.ttf source (defaults to sibling JPDFium)",
    )
    parser.add_argument("--noto-sans", type=Path, required=True)
    parser.add_argument("--noto-serif", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument(
        "--face",
        type=int,
        default=0,
        help="TTC face index; every face shares the same cmap, 0 is Noto CJK JP",
    )
    parser.add_argument(
        "--skip-hash-check",
        action="store_true",
        help="allow inputs whose pinned SHA-256 differs",
    )
    args = parser.parse_args()
    if args.droid is None:
        parser.error("--droid is required when the sibling JPDFium checkout is absent")

    for label, path in (
        ("droid", args.droid),
        ("noto_sans", args.noto_sans),
        ("noto_serif", args.noto_serif),
    ):
        if not path.is_file():
            parser.error(f"{label} source not found: {path}")
        check_hash(label, path, SOURCE_HASHES[label], not args.skip_hash_check)

    base = TTFont(str(args.droid), recalcTimestamp=False)
    sans = TTFont(str(args.noto_sans), fontNumber=args.face, lazy=True)
    serif = TTFont(str(args.noto_serif), fontNumber=args.face, lazy=True)
    scale = base["head"].unitsPerEm / sans["head"].unitsPerEm

    added_codepoints, added_glyphs = add_missing_glyphs(base, sans, serif)
    apply_metadata(base, sans, scale)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    temp = args.out.with_name(f".{args.out.name}.{os.getpid()}.tmp")
    try:
        base.save(str(temp))
        os.replace(temp, args.out)
    finally:
        temp.unlink(missing_ok=True)

    print(
        f"{args.out}: {added_glyphs} glyphs / {added_codepoints} codepoints added, "
        f"{len(base.getGlyphOrder())} glyphs, {len(base.getBestCmap())} cmap entries, "
        f"{args.out.stat().st_size} bytes"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
