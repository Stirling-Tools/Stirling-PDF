"""Subset osd.traineddata to Latin+Common+Cyrillic+Greek scripts (~4.1 MB gz saved).

The stock OSD model is a legacy (non-LSTM) template classifier: 97% of its bytes are the
inttemp component (56 class pruners of 110 KB each dominate). Orientation detection still
works on excluded scripts by abstention (confidence below the consumers' gate), never by
mis-rotation (measured on tesseract 5.5.5 --psm 0 across rotations/scripts). Surgery:
subset unicharset/pffmtable/normproto by kept characters, rebuild inttemp with remapped
class pruners and verbatim kept class blobs. Fails loud on any structural surprise.
"""

import glob
import struct
import sys
from array import array
from pathlib import Path

KEEP_SCRIPTS = {"Latin", "Common", "Cyrillic", "Greek"}
PRUNER_BYTES = 24 * 24 * 24 * 2 * 4


def parse_toc(data: bytes) -> list[int]:
    (count,) = struct.unpack_from("<i", data, 0)
    assert 6 <= count <= 64, f"unexpected component count {count}"
    return list(struct.unpack_from("<%dq" % count, data, 4))


def component_bytes(data: bytes, offsets: list[int], index: int) -> bytes | None:
    start = offsets[index]
    if start < 0:
        return None
    end = next((o for o in offsets[index + 1 :] if o >= start), len(data))
    return data[start:end]


def subset_unicharset(raw: bytes) -> tuple[bytes, dict[int, int], set[str]]:
    lines = raw.decode("utf-8", errors="ignore").splitlines()
    rows = []
    for line in lines[1:]:
        main, _, comment = line.partition("\t")
        rows.append((main.split(), comment))
    keep_idx = [i for i, (t, _c) in enumerate(rows) if t[2] in KEEP_SCRIPTS or t[0] == "NULL"]
    old2new = {old: new for new, old in enumerate(keep_idx)}
    new_lines = [str(len(keep_idx))]
    kept_chars: set[str] = set()
    for old in keep_idx:
        toks, comment = rows[old]
        kept_chars.add(toks[0])
        other = int(toks[3])
        new_other = old2new.get(other, 0) if other != 0 else 0
        new_lines.append(f"{toks[0]} {toks[1]} {toks[2]} {new_other}" + (f"\t{comment}" if comment else ""))
    return ("\n".join(new_lines) + "\n").encode(), old2new, kept_chars


def subset_inttemp(data: bytes, old2new: dict[int, int]) -> bytes:
    nclasses, version, npruners, _dup = struct.unpack_from("<IiII", data, 0)
    assert version == -4, f"unexpected inttemp version {version}"
    off = 16
    pruners_off = off
    off += PRUNER_BYTES * npruners
    class_slices = []
    for _ in range(nclasses):
        start = off
        off += 2  # numprotos uint16
        nsets, nconfigs = data[off], data[off + 1]
        off += 2 + 2 * nconfigs + nsets * 64 + nsets * 2304 + 4
        class_slices.append(data[start:off])
    tail = data[off:]
    keep_idx = sorted(old2new)
    new_nprun = (len(keep_idx) + 31) // 32
    orig_words = array("I")
    orig_words.frombytes(data[pruners_off : pruners_off + npruners * PRUNER_BYTES])
    new_words = array("I", bytes(new_nprun * PRUNER_BYTES))
    buckets = 24 * 24 * 24
    for old, new in old2new.items():
        old_w, old_bit = (old % 32) // 16, (old % 16) * 2
        new_w, new_bit = (new % 32) // 16, (new % 16) * 2
        for b in range(buckets):
            oval = (orig_words[(old // 32 * buckets + b) * 2 + old_w] >> old_bit) & 3
            if oval:
                new_words[(new // 32 * buckets + b) * 2 + new_w] |= oval << new_bit
    out = bytearray(struct.pack("<IiII", len(keep_idx), -4, new_nprun, len(keep_idx)))
    out += new_words.tobytes()
    for old in keep_idx:
        out += class_slices[old]
    out += tail
    return bytes(out)


def subset_normproto(raw: bytes, kept_chars: set[str]) -> bytes:
    head, rest = raw.decode("utf-8", errors="ignore").split("\n\n", 1)
    kept = [blk for blk in rest.strip("\n").split("\n\n") if blk.splitlines()[0].rsplit(" ", 1)[0] in kept_chars]
    return (head + "\n\n" + "\n\n".join(kept) + "\n").encode()


def subset_pffmtable(raw: bytes, kept_chars: set[str]) -> bytes:
    kept = []
    for line in raw.decode("utf-8", errors="ignore").splitlines():
        if line.strip() and line.rsplit(" ", 1)[0].strip() in kept_chars:
            kept.append(line)
    return ("\n".join(kept) + "\n").encode()


def main() -> int:
    candidates = glob.glob("/usr/share/tesseract-ocr/*/tessdata/osd.traineddata")
    assert len(candidates) == 1, f"expected one osd.traineddata, found {candidates}"
    path = Path(candidates[0])
    data = path.read_bytes()
    offsets = parse_toc(data)
    unicharset = component_bytes(data, offsets, 1)
    inttemp = component_bytes(data, offsets, 3)
    pffmtable = component_bytes(data, offsets, 4)
    normproto = component_bytes(data, offsets, 5)
    assert unicharset and inttemp and pffmtable and normproto, "osd components missing; refusing"

    new_unicharset, old2new, kept_chars = subset_unicharset(unicharset)
    replacements = {
        1: new_unicharset,
        3: subset_inttemp(inttemp, old2new),
        4: subset_pffmtable(pffmtable, kept_chars),
        5: subset_normproto(normproto, kept_chars),
    }

    count = len(offsets)
    header_len = 4 + 8 * count
    body = bytearray()
    new_offsets: list[int] = []
    cursor = header_len
    for i in range(count):
        if i in replacements:
            new_offsets.append(cursor)
            body += replacements[i]
            cursor += len(replacements[i])
        elif offsets[i] >= 0:
            payload = component_bytes(data, offsets, i)
            assert payload is not None
            new_offsets.append(cursor)
            body += payload
            cursor += len(payload)
        else:
            new_offsets.append(-1)
    out = bytearray(struct.pack("<i", count))
    out += struct.pack("<%dq" % count, *new_offsets)
    out += body
    assert len(out) < len(data) // 4, f"subset osd unexpectedly large: {len(out)} vs {len(data)}"
    tmp = path.with_suffix(".traineddata.tmp")
    tmp.write_bytes(bytes(out))
    tmp.replace(path)
    print(f"osd.traineddata: {len(data)} -> {len(out)} bytes (scripts {sorted(KEEP_SCRIPTS)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
