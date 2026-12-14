#!/usr/bin/env python3
"""Fail if any ELF under the given roots DT_NEEDEDs a forbidden library.

Used by the runtime stage after the minimal-libxml2/libtiff replacements:
dropping a package can silently break a shared-library consumer, and the
build must fail instead of shipping a tesseract/Pillow that dies at runtime.
"""

import struct
import sys
from pathlib import Path

FORBIDDEN = (b"libLerc.so.4", b"libjbig.so.0", b"libdeflate.so.0")


def needed(data: bytes) -> list[bytes]:
    if len(data) < 52 or data[:4] != b"\x7fELF":
        return []
    endian = "<" if data[5] == 1 else ">"
    is64 = data[4] == 2

    def u(fmt: str, off: int) -> int:
        return struct.unpack_from(endian + fmt, data, off)[0]

    try:
        if is64:
            e_shoff = u("Q", 0x28)
            e_shentsize, e_shnum, e_shstrndx = u("H", 0x3A), u("H", 0x3C), u("H", 0x3E)
        else:
            e_shoff = u("I", 0x20)
            e_shentsize, e_shnum, e_shstrndx = u("H", 0x2E), u("H", 0x30), u("H", 0x32)
        if e_shoff == 0 or e_shnum == 0:
            return []
        # (type, offset, size, link) per section
        sections = []
        for i in range(e_shnum):
            off = e_shoff + i * e_shentsize
            if is64:
                sections.append(
                    (u("I", off + 4), u("Q", off + 24), u("Q", off + 32), u("I", off + 40))
                )
            else:
                sections.append(
                    (u("I", off + 4), u("I", off + 16), u("I", off + 20), u("I", off + 24))
                )
        out = []
        for typ, offset, size, link in sections:
            if typ != 6:  # SHT_DYNAMIC
                continue
            str_off = sections[link][1]
            idx = 0
            while idx < size:
                if is64:
                    tag = u("q", offset + idx)
                    val = u("Q", offset + idx + 8)
                    idx += 16
                else:
                    tag = u("i", offset + idx)
                    val = u("I", offset + idx + 4)
                    idx += 8
                if tag == 0:
                    break
                if tag == 1:  # DT_NEEDED
                    end = data.index(b"\x00", str_off + val)
                    out.append(data[str_off + val : end])
        return out
    except (struct.error, IndexError, ValueError):
        return []


def main() -> int:
    bad = []
    for root in sys.argv[1:]:
        for path in Path(root).rglob("*"):
            if not path.is_file() or path.is_symlink():
                continue
            try:
                data = path.read_bytes()
            except OSError:
                continue
            if not data.startswith(b"\x7fELF"):
                continue
            for lib in needed(data):
                if lib in FORBIDDEN:
                    bad.append(f"{path}: DT_NEEDED {lib.decode()}")
    for line in bad:
        print(line, file=sys.stderr)
    if bad:
        print("forbidden library still referenced; refusing to ship", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
