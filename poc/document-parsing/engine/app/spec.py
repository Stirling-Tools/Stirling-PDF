"""Spec document assembly and validation."""
import json
from functools import lru_cache

import jsonschema

from .config import SPEC
from .geometry import to_spec_box


@lru_cache(maxsize=1)
def validator():
    schema = json.loads(SPEC.read_text(encoding="utf-8"))
    return jsonschema.Draft202012Validator(schema)


def page_entry(p, engine, text_layer, **kw):
    d = {"page": p.no, "width": round(p.width, 3), "height": round(p.height, 3), "rotation": p.rotation,
         "engine": engine, "textLayer": text_layer}
    d.update({k: v for k, v in kw.items() if v is not None})
    return d


def block(page, btype, text, box_pt, engine, local_order, conf=None, source="engine", **kw):
    """box_pt in points (top-left); None means the engine gave no geometry."""
    b = {"id": "", "type": btype, "page": page.no, "order": local_order, "text": text or "", "engine": engine,
         "boxSource": source if box_pt is not None else "none"}
    if box_pt is not None:
        b["box"] = to_spec_box(box_pt, page.width, page.height)
    if conf is not None:
        b["confidence"] = round(min(1.0, max(0.0, float(conf))), 4)
    b.update({k: v for k, v in kw.items() if v is not None})
    return b


def renumber(blocks):
    """Sort by (page, local order), then give global order and unique ids."""
    blocks.sort(key=lambda b: (b["page"], b["order"]))
    seen = set()
    for n, b in enumerate(blocks):
        b["order"] = n
        base = b["id"] or f"p{b['page']}-{b.get('engine', 'x')}-{n}"
        bid, k = base, 1
        while bid in seen:
            k += 1; bid = f"{base}-{k}"
        b["id"] = bid; seen.add(bid)
    return blocks


def document(doc_name, page_count, pages, blocks, run, extra=None, facts=None, fields=None):
    d = {"schema": "stirling.document", "version": "1.0", "source": {"file": doc_name, "pageCount": page_count},
         "pages": pages, "blocks": blocks, "run": run}
    if extra:
        d["extra"] = extra
    if facts:
        d["facts"] = facts
    if fields:
        d["fields"] = fields
    return d


def validate(d):
    """Validate in place; problems go to run.notes, never raise."""
    errs = sorted(validator().iter_errors(d), key=lambda e: list(e.absolute_path))
    notes = d.setdefault("run", {}).setdefault("notes", [])
    for e in errs[:20]:
        notes.append(f"schema: {'/'.join(str(p) for p in e.absolute_path)}: {e.message[:200]}")
    d["run"]["schemaValid"] = not errs
    return not errs
