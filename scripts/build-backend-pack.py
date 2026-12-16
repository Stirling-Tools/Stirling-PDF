#!/usr/bin/env python3
"""Build the downloadable backend pack (jar + JRE) for a desktop target.

Deterministic solid tar (sorted entries, fixed timestamps/owners) compressed
with zstd-19, plus a JSON manifest with per-file SHA-256s. The deterministic
tar is what makes consecutive packs delta-friendly: unchanged regions patch
byte-for-byte (see backend-delta.py). Layout inside the pack matches the
bundle: `runtime/jre/...` and `libs/<jar>`.

Usage: build-backend-pack.py --jre DIR --jar FILE --target NAME \
           --version X.Y.Z --out PACK.tar.zst --manifest MANIFEST.json
"""

import argparse
import hashlib
import json
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jre", required=True, type=Path)
    parser.add_argument("--jar", required=True, type=Path)
    parser.add_argument("--target", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    args = parser.parse_args()

    entries: list[tuple[Path, str]] = []
    for path in sorted(args.jre.rglob("*")):
        if path.is_symlink() or path.is_file():
            entries.append((path, str(Path("runtime/jre") / path.relative_to(args.jre))))
    entries.append((args.jar, f"libs/{args.jar.name}"))
    entries.sort(key=lambda item: item[1])

    files = [
        {
            "path": arcname,
            "sha256": sha256_file(path),
            "size": path.stat().st_size if not path.is_symlink() else 0,
        }
        for path, arcname in entries
    ]

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".tar", delete=False) as tmp:
        tar_path = Path(tmp.name)
    try:
        with tarfile.open(tar_path, "w", format=tarfile.PAX_FORMAT) as tar:
            for path, arcname in entries:
                info = tar.gettarinfo(str(path), arcname)
                info.mtime = 0
                info.uid = 0
                info.gid = 0
                info.uname = ""
                info.gname = ""
                if path.is_symlink():
                    info.type = tarfile.SYMTYPE
                    info.linkname = str(path.readlink())
                    info.size = 0
                    tar.addfile(info)
                elif path.is_file():
                    with path.open("rb") as handle:
                        tar.addfile(info, handle)
        subprocess.run(
            ["zstd", "-19", "-q", "-f", str(tar_path), "-o", str(args.out)],
            check=True,
        )
    finally:
        tar_path.unlink(missing_ok=True)

    manifest = {
        "format": 1,
        "target": args.target,
        "version": args.version,
        "pack": args.out.name,
        "packSha256": sha256_file(args.out),
        "packSize": args.out.stat().st_size,
        "files": files,
    }
    args.manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(
        f"{args.out.name}: {manifest['packSize']} bytes, "
        f"{len(files)} files, sha256 {manifest['packSha256'][:12]}..."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
