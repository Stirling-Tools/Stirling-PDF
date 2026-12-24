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
