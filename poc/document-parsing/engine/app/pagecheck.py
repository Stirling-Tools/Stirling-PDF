"""Per-page check: what kind of page is this? From the fast result when it has one, else computed here."""
import re

from .pdfdoc import image_coverage, ruled_lines, visible

FORM_WORDS = re.compile(r"\b(name|date|signature|sign|address|phone|email|dob|birth|postcode|zip|city)\b", re.I)


def from_fast(fast):
    """The fast parser's PageCheck list, wherever it put it."""
    if not isinstance(fast, dict):
        return None
    paths = [(a, *b, k) for k in ("pageChecks", "pageCheck") for a, *b in
             (("extra", "fast"), ("extra",), ("run",), ("facts",))]
    for path in paths:
        cur = fast
        for k in path:
            cur = cur.get(k) if isinstance(cur, dict) else None
        if isinstance(cur, list) and cur:
            return {int(c["page"]): c for c in cur if isinstance(c, dict) and "page" in c}
    return None


def garbled(chars):
    vis = visible(chars)
    if not vis:
        return 0.0
    bad = sum(1 for c in vis if c.ch == "\ufffd" or 0xE000 <= ord(c.ch[0]) <= 0xF8FF or ord(c.ch[0]) < 32)
    return bad / len(vis)


def columns(chars, W, H):
    """1 + gutters: x bins empty in at least half the 12 pt bands that have text on both sides."""
    vis = visible(chars)
    if len(vis) < 200:
        return 1
    bands = {}
    for c in vis:
        bands.setdefault(int(c.cy // 12), set()).add(min(49, max(0, int(c.cx / W * 50))))
    full = [b for b in bands.values() if len(b) > 5]
    good = []
    for x in range(10, 40):
        n = sum(1 for occ in full if x not in occ and min(occ) < x < max(occ))
        good.append(n >= max(8, 0.5 * len(full)))
    return 1 + sum(1 for k in range(len(good)) if good[k] and (k == 0 or not good[k - 1]))


def compute(page, widgets):
    chars = page.chars()
    vis = visible(chars)
    text = "".join(c.ch for c in chars)
    cov, rules = image_coverage(page), ruled_lines(page)
    g = garbled(chars)
    n = len(vis)
    return {"page": page.no, "hasText": n > 0, "charCount": n, "imageCoverage": round(cov, 3),
            "garbledRatio": round(g, 3), "ruledLines": rules, "columns": columns(chars, page.width, page.height),
            "widgets": widgets, "likelyScan": (n < 30 and cov > 0.5) or g > 0.3,
            "likelyTable": rules >= 8, "likelyForm": widgets == 0 and rules >= 3 and len(FORM_WORDS.findall(text)) >= 3,
            "source": "engine"}
