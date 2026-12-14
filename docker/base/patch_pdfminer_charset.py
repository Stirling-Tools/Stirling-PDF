"""Make pdfminer's charset_normalizer import optional so the package can be pruned.

pdfminer only uses it in make_compat_str to guess an encoding for bytes values. Without the
package, fall back to UTF-8 with replacement (the garbled-string paths this affects are
already-lossy metadata strings). Fails loudly if the upstream lines move.
"""

from pathlib import Path

TARGET = Path("/opt/venv/lib/python3.12/site-packages/pdfminer/utils.py")

OLD_IMPORT = "import charset_normalizer  # For str encoding detection"
OLD_DETECT = """        enc = charset_normalizer.detect(o)
        if enc["encoding"] is None:
            return str(o)"""


def main() -> None:
    source = TARGET.read_text(encoding="utf-8")
    assert OLD_IMPORT in source, "pdfminer charset_normalizer import not found - layout changed, re-audit prune"
    assert OLD_DETECT in source, "pdfminer make_compat_str body not found - layout changed, re-audit prune"
    source = source.replace(
        OLD_IMPORT,
        "try:\n"
        f"    {OLD_IMPORT}\n"
        "except ImportError:  # charset_normalizer pruned from image (see Dockerfile comment)\n"
        "    charset_normalizer = None",
    )
    source = source.replace(
        OLD_DETECT,
        '        if charset_normalizer is None:\n'
        '            return o.decode("utf-8", errors="replace")\n'
        "        enc = charset_normalizer.detect(o)\n"
        '        if enc["encoding"] is None:\n'
        "            return str(o)",
    )
    TARGET.write_text(source, encoding="utf-8")
    print("patched pdfminer charset_normalizer import to optional")


if __name__ == "__main__":
    main()
