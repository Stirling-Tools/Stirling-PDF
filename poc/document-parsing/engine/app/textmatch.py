"""Recover boxes for model text by fuzzy-aligning it to the PDF text layer."""
import re

from rapidfuzz import fuzz

from .geometry import union


def tokens(chars):
    """Words from PDFium chars: split on whitespace and on gaps in content-stream order."""
    out, cur, prev = [], [], None
    for c in chars:
        if not c.ch.strip() or (prev is not None and c.i != prev + 1):
            if cur:
                out.append(cur); cur = []
        if c.ch.strip():
            cur.append(c)
        prev = c.i
    if cur:
        out.append(cur)
    return [{"text": "".join(c.ch for c in w), "box": union([c.box for c in w])} for w in out]


class Matcher:
    def __init__(self, chars):
        self.toks = tokens(chars)
        self.text, self.starts = "", []
        for t in self.toks:
            self.starts.append(len(self.text)); self.text += norm(t["text"]) + " "
        self.lower = self.text.lower()  # same length, so offsets still line up

    def match(self, text, min_score=70):
        """(box in points, score) or (None, score). Case-sensitive first, then case-blind."""
        q = norm(text)
        if not q or not self.toks:
            return None, 0.0
        a = fuzz.partial_ratio_alignment(q, self.text)
        if a is None or a.score < 90:
            b = fuzz.partial_ratio_alignment(q.lower(), self.lower)
            a = b if b is not None and (a is None or b.score > a.score) else a
        if a is None or a.score < min_score:
            return None, (a.score if a else 0.0)
        hit = [t["box"] for t, s in zip(self.toks, self.starts) if s < a.dest_end and s + len(norm(t["text"])) > a.dest_start]
        return (union(hit) if hit else None), a.score


def norm(s):
    return re.sub(r"\s+", " ", s or "").strip()
