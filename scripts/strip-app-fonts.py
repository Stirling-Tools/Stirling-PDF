#!/usr/bin/env python3
"""Strip bundled TTFs from app.jar (backend image only).

The backend image ships the same fonts loose in /usr/share/fonts/truetype/
(flat copy, kept for PDFBox's system-dir font scan and Ghostscript/fontconfig).
Keeping the jar copy too duplicated ~19.9 MB compressed (42 TTFs, verified
byte-identical). BundledFontsExtractor now falls back to the flat system set
when the classpath yields nothing, and direct classpath readers resolve via
BundledFontsExtractor.openBundledFont, so the jar copy is dead in this image.
Non-TTF entries (licences, any future woff2) stay -- they have no loose copy.
Fails loud if fewer than the known 42 TTFs are found (layout change).
Rewrites deterministically (1980-02-01 timestamps) like strip-app-locales.py.

Usage: strip-app-fonts.py <app.jar>
"""

import re
import sys
import zipfile
from pathlib import Path

FONT_RE = re.compile(r"^static/fonts/[^/]+\.ttf$")
EPOCH = (1980, 2, 1, 0, 0, 0)
MIN_FONTS = 42


def main() -> int:
    jar = Path(sys.argv[1])
    zin = zipfile.ZipFile(jar)
    entries = []
    dropped = 0
    dropped_count = 0
    for info in zin.infolist():
        if FONT_RE.match(info.filename):
            dropped += info.compress_size
            dropped_count += 1
            continue
        entries.append((info, zin.read(info.filename)))
    zin.close()
    assert dropped_count >= MIN_FONTS, (
        f"only {dropped_count} bundled TTFs in {jar}; refusing to strip "
        "(jar layout changed -- update the loose system COPY and this guard)"
    )
    assert not any(
        FONT_RE.match(info.filename) for info, _ in entries
    ), "TTF survived the strip"

    tmp = jar.with_suffix(".jar.tmp")
    with zipfile.ZipFile(tmp, "w") as zout:
        for info, data in entries:
            zi = zipfile.ZipInfo(info.filename, date_time=EPOCH)
            zi.compress_type = info.compress_type
            zi.external_attr = info.external_attr
            zi.internal_attr = info.internal_attr
            zi.create_system = info.create_system
            zout.writestr(zi, data)
    tmp.replace(jar)
    print(f"font strip: dropped {dropped_count} TTFs, ~{dropped} compressed bytes from {jar.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
