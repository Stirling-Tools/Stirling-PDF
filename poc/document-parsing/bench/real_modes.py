"""Runs POC modes on real PDFs through the gateway; saves JSON, timings and block text per mode.
Usage: real_modes.py <pdf_dir> <out_dir> [modes]; text/<mode>/<pdf>.txt feeds columns/score.py."""

import json
import sys
import time
from pathlib import Path

import requests

API = "http://localhost:8600/api/parse"
MODES = ["fast", "layout", "order", "tables", "ocr", "forms", "auto"]


def main():
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    modes = sys.argv[3].split(",") if len(sys.argv) > 3 else MODES
    summary = []
    for pdf in sorted(src.glob("*.pdf")):
        for mode in modes:
            t = time.perf_counter()
            with pdf.open("rb") as fh:
                r = requests.post(API, params={"mode": mode}, files={"file": (pdf.name, fh, "application/pdf")}, timeout=900)
            ms = (time.perf_counter() - t) * 1e3
            row = {"pdf": pdf.name, "mode": mode, "status": r.status_code, "ms": round(ms)}
            if r.ok:
                doc = r.json()
                pages = len(doc.get("pages", [])) or 1
                blocks = doc.get("blocks", [])
                row |= {
                    "pages": pages,
                    "ms_per_page": round(ms / pages),
                    "blocks": len(blocks),
                    "types": sorted({b.get("type") for b in blocks}),
                    "valid": (doc.get("run") or {}).get("valid"),
                    "notes": (doc.get("run") or {}).get("notes", [])[:3],
                }
                (out / "json" / mode).mkdir(parents=True, exist_ok=True)
                (out / "json" / mode / f"{pdf.name}.json").write_text(json.dumps(doc), encoding="utf-8")
                (out / "text" / mode).mkdir(parents=True, exist_ok=True)
                (out / "text" / mode / f"{pdf.name}.txt").write_text(
                    "\n".join(b.get("text") or "" for b in blocks), encoding="utf-8")
            else:
                row["error"] = r.text[:300]
            summary.append(row)
            print(json.dumps({k: v for k, v in row.items() if k != "notes"}), flush=True)
    (out / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
