"""Unregister ocrmypdf's pypdfium and null_ocr builtin plugins.

pypdfium2 is deleted from the venv (Ghostscript rasterizer fallback is
upstream-supported), so its plugin can never load; Stirling never passes
--ocr-engine, so null_ocr is equally unreachable. Removing their registration
lines keeps the plugin manager from importing the deleted modules (same
pattern as patch_rapidocr.py).
"""

import pathlib

PLUGINS = ("pypdfium", "null_ocr")

PLUGIN_MANAGER = next(
    pathlib.Path("/opt/venv/lib").glob(
        "python*/site-packages/ocrmypdf/_plugin_manager.py"
    )
)

lines = PLUGIN_MANAGER.read_text().splitlines(keepends=True)
kept = [line for line in lines if not any(p in line for p in PLUGINS)]
assert len(kept) < len(lines), "plugin registrations not found"
PLUGIN_MANAGER.write_text("".join(kept))
print(f"patching {PLUGIN_MANAGER}: removed {len(lines) - len(kept)} plugin lines")
