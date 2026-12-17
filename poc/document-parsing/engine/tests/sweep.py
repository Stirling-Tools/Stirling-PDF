"""POST every sample through the modes that apply; save samples/results/<id>.<mode>.json. Stdlib only.
Usage: [SWEEP_IDS=a,b] python sweep.py ENGINE_URL SAMPLES_DIR [mode ...]; no modes = bestModes + auto."""
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ENGINE_MODES = {"layout", "order", "tables", "ocr", "forms", "vision", "docling", "auto"}


def post(url, name, data, timeout=1800):
    b = uuid.uuid4().hex
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
            f"Content-Type: application/pdf\r\n\r\n").encode() + data + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(url, body, {"Content-Type": f"multipart/form-data; boundary={b}"})
    t = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read()), (time.perf_counter() - t) * 1000
    except urllib.error.HTTPError as e:
        return e.code, {"error": e.read().decode(errors="replace")[:500]}, (time.perf_counter() - t) * 1000


def main(engine, samples, only):
    manifest = json.loads((samples / "manifest.json").read_text())
    ids = [i for i in os.environ.get("SWEEP_IDS", "").split(",") if i]
    manifest = [s for s in manifest if not ids or s["id"] in ids]
    out = samples / "results"; out.mkdir(exist_ok=True)
    rows = []
    for s in manifest:
        modes = only or sorted((set(s["bestModes"]) | {"auto"}) & ENGINE_MODES)
        data = (samples / s["file"]).read_bytes()
        for mode in modes:
            key, q = mode, f"mode={mode}"
            if mode == "layout-pp":
                key, q = "layout-pp", "mode=layout&layoutModel=pp"
            elif mode.startswith("vision-"):
                key, q = "vision", f"mode=vision&visionBackend={mode.split('-', 1)[1]}"
            code, doc, ms = post(f"{engine}/parse?{q}", Path(s["file"]).name, data)
            ok = code == 200 and doc.get("run", {}).get("schemaValid") is True
            if code == 200:
                (out / f"{s['id']}.{key}.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False), encoding="utf-8")
            pages = s["pages"]
            row = {"id": s["id"], "mode": key, "status": code, "valid": ok, "wallMs": round(ms),
                   "msPerPage": round(ms / pages), "blocks": len(doc.get("blocks", [])),
                   "routes": [p.get("route") for p in doc.get("pages", [])] if mode == "auto" else None,
                   "notes": (doc.get("run", {}).get("notes") or [])[:3] if code == 200 else doc.get("error")}
            rows.append(row)
            print(json.dumps(row, ensure_ascii=False), flush=True)
    return rows


if __name__ == "__main__":
    rows = main(sys.argv[1].rstrip("/"), Path(sys.argv[2]), sys.argv[3:])
    print(f"{sum(r['valid'] for r in rows)}/{len(rows)} ok")
