#!/usr/bin/env python3
"""Strip non-en-US UI locales from the application jar (Docker standard/ultra/backend images).

Removes static/locales/*/translation.toml except en-US and pins ui.languages to ["en-US"] in
settings.yml.template so _the offered language list matches the shipped files_. The fat image
keeps every locale for air-gapped deployments. Fails loud if the expected entries are absent.
Rewrites deterministically (1980-02-01 timestamps) like slim-jar-surgery.py.

Usage: strip-app-locales.py <app.jar>
"""

import re
import sys
import zipfile
from pathlib import Path

LOCALE_RE = re.compile(r"^static/locales/([^/]+)/translation\.toml$")
LANG_LINE_RE = re.compile(r"^(\s*languages:\s*)\[\](.*)$", re.M)
EPOCH = (1980, 2, 1, 0, 0, 0)
KEEP_LOCALE = "en-US"


def main() -> int:
    jar = Path(sys.argv[1])
    zin = zipfile.ZipFile(jar)
    names = zin.namelist()
    locales = {
        m.group(1) for name in names if (m := LOCALE_RE.match(name))
    }
    assert KEEP_LOCALE in locales, f"{KEEP_LOCALE} locale missing from {jar}; refusing to strip"
    assert "settings.yml.template" in names, "settings.yml.template missing; refusing to strip"

    entries = []
    dropped = 0
    for info in zin.infolist():
        name = info.filename
        m = LOCALE_RE.match(name)
        if m and m.group(1) != KEEP_LOCALE:
            dropped += info.compress_size
            continue
        data = zin.read(name)
        if name == "settings.yml.template":
            text = data.decode("utf-8")
            text, count = LANG_LINE_RE.subn(r'\g<1>["en-US"]\g<2>', text, count=1)
            assert count == 1, "ui.languages template line not found; refusing to strip"
            data = text.encode("utf-8")
        entries.append((info, data))
    zin.close()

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
    print(f"locale strip: dropped {len(locales) - 1} locales, ~{dropped} compressed bytes from {jar.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
