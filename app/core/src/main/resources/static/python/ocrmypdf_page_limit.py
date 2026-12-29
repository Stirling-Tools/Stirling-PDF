"""OCRmyPDF plugin that limits how many pixels it draws a page with.

OCRmyPDF draws the whole page as sharply as the sharpest image on it, so one photo shrunk to the
size of a logo can need tens of gigabytes. It has no option to limit this.
"""

import math

from ocrmypdf import _pipeline
from ocrmypdf.helpers import Resolution

# A4 at about 1000 DPI, which takes OCRmyPDF roughly 1 GB
MAX_PAGE_PIXELS = 100_000_000


def user_unit(page):
    return float(page.userunit or 1)


def max_canvas_dpi(page):
    square_inches = float(page.width_inches * page.height_inches) / user_unit(page) ** 2
    return math.sqrt(MAX_PAGE_PIXELS / max(square_inches, 0.01))


def max_page_dpi(page):
    return max_canvas_dpi(page) * user_unit(page)


def limited(find_dpi, max_dpi):
    def dpi(context, *args, **kwargs):
        # Before version 15 the page itself is passed, not its context
        page = getattr(context, "pageinfo", context)
        found = find_dpi(context, *args, **kwargs)
        limit = max_dpi(page)
        return Resolution(min(found.x, limit), min(found.y, limit))

    dpi.is_limited = True
    return dpi


for name, max_dpi in {
    "get_canvas_square_dpi": max_canvas_dpi,
    "get_page_square_dpi": max_page_dpi,
}.items():
    find_dpi = getattr(_pipeline, name, None)
    # A worker process loads this file again for every page
    if find_dpi and not hasattr(find_dpi, "is_limited"):
        setattr(_pipeline, name, limited(find_dpi, max_dpi))
