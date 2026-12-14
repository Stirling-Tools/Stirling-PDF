"""Trim genai-prices' bundled price table to the providers this engine can use.

data.py is generated (34 providers, 1,442 models, ~650 KB); the engine only ever
configures anthropic/openai (+ openai-compat fallbacks) and voyageai embeddings.
Slicing is by AST line-span so kept Provider blocks survive verbatim. Fails loud if
the expected providers list shape changes. Token extraction (RequestUsage.extract)
is unaffected for kept providers; .cost() for dropped providers raises LookupError
(the documented contract, and no engine path uses them).
"""

import ast
import sys
import sysconfig
from pathlib import Path

KEEP = {"anthropic", "openai", "voyageai"}


def main() -> int:
    # Scope to the venv's site-packages: a whole-filesystem rglob also finds the
    # uv cache mount's extracted archive copy and fails the count assert.
    candidates = list(Path(sysconfig.get_paths()["purelib"]).rglob("genai_prices/data.py"))
    assert len(candidates) == 1, f"expected one genai_prices/data.py, found {candidates}"
    path = candidates[0]
    src = path.read_text(encoding="utf-8")
    lines = src.splitlines(keepends=True)
    tree = ast.parse(src)
    assign = next(n for n in tree.body if isinstance(n, ast.AnnAssign))
    assert ast.unparse(assign.target) == "providers", "unexpected data.py shape"
    lst = assign.value
    assert isinstance(lst, ast.List) and all(isinstance(e, ast.Call) for e in lst.elts)
    kept: list[str] = []
    blocks: list[str] = []
    for el in lst.elts:
        pid = next(k.value.value for k in el.keywords if k.arg == "id")
        if pid not in KEEP:
            continue
        block = "".join(lines[el.lineno - 1 : el.end_lineno])
        if not block.rstrip().endswith(","):
            block = block.rstrip() + ",\n"
        kept.append(pid)
        blocks.append(block)
    assert set(kept) == KEEP, f"provider set changed: kept={sorted(kept)}"
    for el in lst.elts:
        pid = next(k.value.value for k in el.keywords if k.arg == "id")
        fb = next((k.value for k in el.keywords if k.arg == "fallback_model_providers"), None)
        if pid in KEEP and fb is not None:
            assert all(e.value in KEEP for e in fb.elts), f"dangling fallback from {pid}"
    header = "".join(lines[: lst.elts[0].lineno - 1])
    out = header + "".join(blocks) + "]\n"
    ast.parse(out)
    path.write_text(out, encoding="utf-8")
    print(f"genai-prices trimmed: {len(src)} -> {len(out)} bytes (kept {sorted(KEEP)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
