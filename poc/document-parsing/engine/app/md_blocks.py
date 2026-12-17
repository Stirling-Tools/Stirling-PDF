"""Markdown from a vision model to typed blocks: headings, list items, tables, paragraphs."""
import re

HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
LIST = re.compile(r"^\s*(?:[-*+]|\d+[.)])\s+(.*)$")
RULE = re.compile(r"^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
FENCE = re.compile(r"^```")


def _plain(s):
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    return re.sub(r"[*_`]{1,3}", "", s).strip()


def _row(line):
    return [_plain(c) for c in line.strip().strip("|").split("|")]


def parse(md):
    """Returns [{type, text, level?, cells?}] in document order."""
    out, para, table = [], [], []

    def flush():
        if para:
            out.append({"type": "paragraph", "text": " ".join(para)}); para.clear()
        if table:
            rows = [r for r in table if not RULE.match(r)]
            cells = [{"row": i, "col": j, "text": t, "header": i == 0} for i, r in enumerate(rows)
                     for j, t in enumerate(_row(r))]
            out.append({"type": "table", "text": "\n".join(" | ".join(_row(r)) for r in rows), "cells": cells})
            table.clear()

    for line in (md or "").splitlines():
        s = line.rstrip()
        if FENCE.match(s.strip()):
            continue
        if s.strip().startswith("|"):
            if para:
                out.append({"type": "paragraph", "text": " ".join(para)}); para.clear()
            table.append(s); continue
        if table:
            flush()
        if not s.strip():
            flush(); continue
        m = HEADING.match(s.strip())
        if m:
            flush()
            out.append({"type": "title" if len(m.group(1)) == 1 and not out else "heading", "text": _plain(m.group(2)),
                        "level": len(m.group(1))}); continue
        m = LIST.match(s)
        if m:
            flush(); out.append({"type": "list_item", "text": _plain(m.group(1))}); continue
        para.append(_plain(s))
    flush()
    return [b for b in out if b["text"] or b.get("cells")]
