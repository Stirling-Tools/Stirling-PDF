"""Build time only: download the pinned model files in models.json and check sha256."""
import hashlib
import json
import os
import sys
import urllib.request

ROOT = os.environ.get("MODELS_DIR", "/models")
GROUPS = set(sys.argv[2:])  # optional filter, so heavy groups can sit in their own layer


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(spec):
    models = json.load(open(spec))["models"]
    seen = {}
    for m in models:
        if m.get("image") or not m.get("path") or (GROUPS and m["group"] not in GROUPS):
            continue
        p = m["path"] if os.path.isabs(m["path"]) else os.path.join(ROOT, m["path"])
        if not os.path.isabs(m["path"]):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            urllib.request.urlretrieve(m["url"], p)
        got = sha(p)
        if m.get("sha256") and got != m["sha256"]:
            raise SystemExit(f"sha256 mismatch for {m['id']}: {got}")
        seen[m["id"]] = {"sha256": got, "bytes": os.path.getsize(p)}
        print(m["id"], got, os.path.getsize(p), flush=True)
    path = os.path.join(ROOT, "manifest.json")
    old = json.load(open(path)) if os.path.exists(path) else {}
    json.dump(old | seen, open(path, "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1])
