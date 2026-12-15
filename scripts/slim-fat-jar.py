#!/usr/bin/env python3
"""Run slim-jar-surgery over every nested jar in a Spring Boot fat jar.

Docker images already ship surgared dependency jars; the desktop bundle stages
the raw bootJar, so the dead bytes (signatures, versions/ trees, LVT, licences)
ride along in every installer. This rewrites BOOT-INF/lib/*.jar entries in
place, preserving entry order, compression type (lib entries must stay STORED
for the Boot loader) and timestamps. Jars with nothing to drop stay
byte-identical.

Usage: slim-fat-jar.py <fat-jar>
"""

import importlib.util
import os
import sys
import tempfile
import zipfile
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "slim_jar_surgery", Path(__file__).resolve().parent / "slim-jar-surgery.py"
)
_surgery = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_surgery)
process_jar = _surgery.process_jar


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        return 2
    fat = Path(sys.argv[1])
    tmpdir = Path(tempfile.mkdtemp(prefix="slim-fat-jar-"))
    try:
        with zipfile.ZipFile(fat) as zin:
            infos = zin.infolist()
            staged: dict[str, bytes] = {}
            total_saved = 0
            for info in infos:
                if info.filename.startswith("BOOT-INF/lib/") and info.filename.endswith(".jar"):
                    entry = tmpdir / Path(info.filename).name
                    entry.write_bytes(zin.read(info.filename))
                    total_saved += process_jar(entry, drop_versions=True, drop_lvt=True)
                    staged[info.filename] = entry.read_bytes()
            out = fat.with_name(fat.name + ".tmp")
            with zipfile.ZipFile(out, "w") as zout:
                for info in infos:
                    data = staged.get(info.filename)
                    if data is None:
                        data = zin.read(info.filename)
                    copied = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                    copied.compress_type = info.compress_type
                    copied.external_attr = info.external_attr
                    copied.internal_attr = info.internal_attr
                    copied.create_system = info.create_system
                    zout.writestr(copied, data)
            os.replace(out, fat)
    finally:
        for leftover in tmpdir.iterdir():
            leftover.unlink()
        tmpdir.rmdir()
    print(f"surgery: saved {total_saved} compressed bytes in {fat.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
