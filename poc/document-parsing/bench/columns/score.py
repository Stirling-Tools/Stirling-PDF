"""Scores reading order (anchor pairs in order) and unbroken multi-line sentences on column pages.
Usage: score.py <outputs_root> [results.json]; reads outputs_root/<engine>/<pdf>.txt."""

import json
import re
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).parent
TRUTH = json.loads((HERE / "truth.json").read_text(encoding="utf-8"))
# Copyrighted test pages keep their anchors in an untracked file.
if (HERE / "truth.local.json").exists():
    TRUTH |= json.loads((HERE / "truth.local.json").read_text(encoding="utf-8"))


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", s.lower())


def score(text: str, truth: dict) -> dict:
    t = norm(text)
    pairs = ok = found = total = 0
    for group in truth["order"]:
        pos = [t.find(norm(a)) for a in group]
        total += len(group)
        found += sum(p >= 0 for p in pos)
        for a, b in zip(pos, pos[1:]):
            pairs += 1
            ok += a >= 0 and b >= 0 and a < b
    contig = sum(norm(c) in t for c in truth["contiguous"])
    return {
        "found": round(found / total, 3),
        "order": round(ok / pairs, 3),
        "contiguous": round(contig / len(truth["contiguous"]), 3),
    }


def main():
    root = Path(sys.argv[1])
    out = {}
    for engine in sorted(p for p in root.iterdir() if p.is_dir()):
        row = {}
        for pdf, truth in TRUTH.items():
            f = engine / f"{pdf}.txt"
            row[pdf] = score(f.read_text(encoding="utf-8", errors="replace"), truth) if f.exists() else None
        out[engine.name] = row
    for engine, row in out.items():
        cells = [f"{k.split('.')[0]}: " + ("missing" if v is None else f"order {v['order']:.2f} contig {v['contiguous']:.2f} found {v['found']:.2f}") for k, v in row.items()]
        print(f"{engine:28s} " + " | ".join(cells))
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
