"""Make pdfminer's cryptography imports lazy so the package can be pruned.

pdfminer only uses cryptography-via-Cipher for AES decryption of encrypted
PDFs. OCRmyPDF rejects encrypted PDFs via pikepdf (EncryptedPdfError) before
pdfminer state is built and offers no password option, so those paths are
unreachable in this image. Fails loudly if the upstream import lines move.
"""

from pathlib import Path

TARGET = Path("/opt/venv/lib/python3.12/site-packages/pdfminer/pdfdocument.py")

OLD_BACKEND = "from cryptography.hazmat.backends import default_backend"
OLD_CIPHER = "from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes"


def main() -> None:
    source = TARGET.read_text(encoding="utf-8")
    assert OLD_BACKEND in source, "pdfminer default_backend import not found - layout changed, re-audit prune"
    assert OLD_CIPHER in source, "pdfminer Cipher import not found - layout changed, re-audit prune"
    source = source.replace(
        OLD_BACKEND,
        "try:\n"
        f"    {OLD_BACKEND}\n"
        "except ImportError:  # cryptography pruned from image (see Dockerfile comment)\n"
        "    default_backend = None",
    )
    source = source.replace(
        OLD_CIPHER,
        "try:\n"
        f"    {OLD_CIPHER}\n"
        "except ImportError:\n"
        "    Cipher = algorithms = modes = None",
    )
    TARGET.write_text(source, encoding="utf-8")
    print("patched pdfminer cryptography imports to lazy")


if __name__ == "__main__":
    main()
