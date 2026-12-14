"""Drop the RapidOCR builtin plugin from ocrmypdf.

Stirling never selects it (--ocr-engine is never passed; the rapidocr extra is
not installed), so the plugin glue ships dead. Removing its registration lines
keeps the plugin manager from importing the deleted module.
"""

import pathlib

PLUGIN_MANAGER = next(
    pathlib.Path("/opt/venv/lib").glob(
        "python*/site-packages/ocrmypdf/_plugin_manager.py"
    )
)

lines = PLUGIN_MANAGER.read_text().splitlines(keepends=True)
kept = [line for line in lines if "rapidocr_ocr" not in line]
assert len(kept) < len(lines), "rapidocr_ocr registration not found"
PLUGIN_MANAGER.write_text("".join(kept))
print(f"patching {PLUGIN_MANAGER}: removed {len(lines) - len(kept)} rapidocr_ocr lines")
