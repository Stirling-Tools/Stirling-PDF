"""PDFium access: page sizes, renders and the native text layer (points, top-left origin)."""
from dataclasses import dataclass, field

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

from .config import SCALE


@dataclass
class Char:
    i: int
    ch: str
    cx: float
    cy: float
    box: tuple  # x0, y0, x1, y1 in points, top-left origin


@dataclass
class Page:
    no: int
    width: float
    height: float
    rotation: int
    _doc: "Doc" = field(repr=False)
    _chars: list = None
    _img: dict = field(default_factory=dict)

    @property
    def raw(self):
        return self._doc.pdf[self.no - 1]

    def chars(self):
        if self._chars is None:
            tp = self.raw.get_textpage(); H = self.height; out = []
            for i in range(tp.count_chars()):
                ch = tp.get_text_range(i, 1)
                l, b, r, t = tp.get_charbox(i)
                out.append(Char(i, ch, (l + r) / 2, H - (b + t) / 2, (l, H - t, r, H - b)))
            self._chars = out
        return self._chars

    def render(self, scale=SCALE):
        if scale not in self._img:
            self._img[scale] = self.raw.render(scale=scale).to_pil().convert("RGB")
        return self._img[scale]

    def render_long_side(self, px):
        return self.render(px / max(self.width, self.height))


class Doc:
    def __init__(self, data: bytes):
        self.data = data
        self.pdf = pdfium.PdfDocument(data)
        self.pages = []
        for n in range(len(self.pdf)):
            p = self.pdf[n]
            w, h = p.get_size()
            self.pages.append(Page(n + 1, w, h, p.get_rotation() % 360, self))

    def __len__(self):
        return len(self.pages)


def visible(chars):
    return [c for c in chars if c.ch.strip()]


def take(chars, box_pt, taken, pad=0.0, mark=True):
    """Indices of visible chars whose centre is inside box_pt and not taken yet."""
    x0, y0, x1, y1 = box_pt
    got = [c.i for c in chars if c.ch.strip() and c.i not in taken
           and x0 - pad <= c.cx <= x1 + pad and y0 - pad <= c.cy <= y1 + pad]
    if mark:
        taken.update(got)
    return got


def render_text(chars, idxs):
    # A gap in content-stream order means a space or line break sat between the two chars.
    s, prev = [], None
    for i in sorted(idxs):
        if prev is not None and i != prev + 1:
            s.append(" ")
        s.append(chars[i].ch); prev = i
    return "".join(s)


def text_in(chars, box_pt, taken):
    return render_text(chars, take(chars, box_pt, taken))


def image_coverage(page: Page):
    """Share of the page area covered by image objects (bbox union approximated by sum, capped)."""
    area = 0.0
    for obj in page.raw.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE], max_depth=3):
        l, b, r, t = obj.get_pos()
        area += max(0, min(r, page.width) - max(l, 0)) * max(0, min(t, page.height) - max(b, 0))
    return min(1.0, area / (page.width * page.height))


def ruled_lines(page: Page):
    """Count thin path objects: horizontal or vertical rules."""
    n = 0
    for obj in page.raw.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_PATH], max_depth=3):
        l, b, r, t = obj.get_pos()
        w, h = r - l, t - b
        if (h <= 2.5 and w >= 20) or (w <= 2.5 and h >= 10):
            n += 1
    return n
