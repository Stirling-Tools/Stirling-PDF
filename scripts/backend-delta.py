#!/usr/bin/env python3
"""Patch one backend pack to the next with zstd's reference delta.

Usage: backend-delta.py <old.tar.zst> <new.tar.zst> <out.delta.zst>

Both packs must come from build-backend-pack.py (deterministic tar), so
unchanged regions match the patch window and only genuinely changed bytes
cost download size. Prints the resulting sizes as JSON.
"""

import json
import subprocess
import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__.strip().splitlines()[-2], file=sys.stderr)
        return 2
    old, new, out = (Path(arg) for arg in sys.argv[1:4])
    subprocess.run(
        ["zstd", "-19", "-q", "-f", f"--patch-from={old}", str(new), "-o", str(out)],
        check=True,
    )
    result = {
        "oldSize": old.stat().st_size,
        "newSize": new.stat().st_size,
        "deltaSize": out.stat().st_size,
        "deltaRatio": round(out.stat().st_size / new.stat().st_size, 4),
    }
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
