"""Strip LSTM DAWG components (18 punc, 19 word, 20 number) from traineddata.

The word DAWG costs ~3.7 MB of the 4.1 MB eng pack; punc/number DAWGs add
~9 KB/lang more. All three measured accuracy-neutral (clean CER identical,
noisy within noise; OCRmyPDF output byte-identical) -- the LSTM recognizer
runs without them. Components 21/22 (unicharset/recoder) are load-fatal if
stripped and stay. Removed components' offsets become -1 and later
components shift up; the component count and all indices are preserved.
Files without these components are untouched. Fails loud if nothing shrinks.
"""

import glob
import struct
import sys
from pathlib import Path

STRIP_INDICES = (18, 19, 20)


def strip(path: Path) -> int:
    data = path.read_bytes()
    if len(data) < 4:
        return 0
    (count,) = struct.unpack_from("<i", data, 0)
    if count <= max(STRIP_INDICES) or len(data) < 4 + 8 * count:
        return 0
    offsets = list(struct.unpack_from("<%dq" % count, data, 4))
    header_len = 4 + 8 * count
    present = [o for o in offsets if o >= header_len]
    ranges: list[tuple[int, int]] = []
    for idx in STRIP_INDICES:
        start = offsets[idx]
        if start < header_len:
            continue
        later = [o for o in present if o > start]
        end = min(later) if later else len(data)
        if end <= start or end > len(data):
            continue
        ranges.append((start, end))
    if not ranges:
        return 0
    ranges.sort()
    cut = sum(end - start for start, end in ranges)
    new_offsets = []
    for i, o in enumerate(offsets):
        if i in STRIP_INDICES and any(s <= o < e for s, e in ranges):
            new_offsets.append(-1)
        elif o >= header_len:
            shift = sum(e - s for s, e in ranges if e <= o)
            new_offsets.append(o - shift)
        else:
            new_offsets.append(o)
    out = bytearray()
    pos = 0
    for start, end in ranges:
        out += data[pos:start]
        pos = end
    out += data[pos:]
    struct.pack_into("<%dq" % count, out, 4, *new_offsets)
    tmp = path.with_suffix(".traineddata.tmp")
    tmp.write_bytes(bytes(out))
    tmp.replace(path)
    (check_count,) = struct.unpack_from("<i", out, 0)
    assert check_count == count, f"{path}: dawg strip verification failed"
    for idx in STRIP_INDICES:
        (off,) = struct.unpack_from("<q", out, 4 + 8 * idx)
        assert off == -1, f"{path}: component {idx} not stripped"
    assert len(out) == len(data) - cut, f"{path}: size accounting failed"
    saved = len(data) - len(out)
    print(f"{path.name}: stripped LSTM DAWGs (18/19/20), -{saved} bytes")
    return saved


def main() -> int:
    total = 0
    for name in sorted(glob.glob("/usr/share/tesseract-ocr/*/tessdata/*.traineddata")):
        total += strip(Path(name))
    assert total > 0, "no traineddata gained from the dawg strip; refusing to ship silently"
    return 0


if __name__ == "__main__":
    sys.exit(main())
