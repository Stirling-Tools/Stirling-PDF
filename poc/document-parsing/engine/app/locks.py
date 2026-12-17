"""PDFium is not thread-safe: every request that opens a PDF with it takes this lock."""
import threading

pdfium_lock = threading.Lock()
