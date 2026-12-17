"""Precompute feature-demo outputs (trust facts, searchable scan) into results/ for offline use.
Usage: python precompute_features.py [gateway url, default http://localhost:8600]; the engine must be up."""
import json
import sys
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
GATEWAY = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8600").rstrip("/")


def post_pdf(op, pdf, query=""):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{pdf.name}\"\r\n"
            "Content-Type: application/pdf\r\n\r\n").encode() + pdf.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(f"{GATEWAY}/api/feature/{op}{query}", data=body, method="POST",
                                 headers={"content-type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.load(r)


def save(sid, key, data):
    (HERE / "results" / f"{sid}.{key}.json").write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")
    print(f"wrote results/{sid}.{key}.json")


def main():
    for s in json.loads((HERE / "manifest.json").read_text(encoding="utf-8")):
        save(s["id"], "trust", post_pdf("trust", HERE / s["file"]))
    save("scanned-letter", "searchable", post_pdf("searchable", HERE / "pdfs" / "scanned-letter.pdf"))


if __name__ == "__main__":
    main()
