"""Map DoclingDocument JSON (raw dict, no docling-core) into stirling.document v1. From the bake-off adapter."""
from collections import Counter

LABELS = {"title": "title", "section_header": "heading", "text": "paragraph", "paragraph": "paragraph",
          "list_item": "list_item", "table": "table", "document_index": "table", "picture": "figure",
          "chart": "figure", "caption": "caption", "page_header": "page_header", "page_footer": "page_footer",
          "footnote": "footnote", "formula": "formula", "code": "code", "checkbox_selected": "checkbox",
          "checkbox_unselected": "checkbox", "key_value_region": "key_value", "form": "form_field",
          "handwritten_text": "paragraph", "reference": "paragraph"}
stats = Counter()  # reset per call by convert_with_stats


def to_box(bb, W, H):
    """Docling bbox (points, either origin) -> 0-1 top-left box."""
    l, r = bb["l"], bb["r"]
    if bb.get("coord_origin", "TOPLEFT") == "BOTTOMLEFT":
        top, bottom = H - bb["t"], H - bb["b"]
        stats["box_bottomleft"] += 1
    else:
        top, bottom = bb["t"], bb["b"]
        stats["box_topleft"] += 1
    vals = [l / W, top / H, (r - l) / W, (bottom - top) / H]
    clamped = [min(1.0, max(0.0, v)) for v in vals]
    if clamped != vals:
        stats["box_values_clamped"] += 1
    return dict(zip(("left", "top", "width", "height"), clamped))


def union(boxes):
    l = min(b["left"] for b in boxes); t = min(b["top"] for b in boxes)
    r = max(b["left"] + b["width"] for b in boxes); btm = max(b["top"] + b["height"] for b in boxes)
    return {"left": l, "top": t, "width": r - l, "height": btm - t}


def convert(d, stem, conf, engine):
    sizes = {int(k): (v["size"]["width"], v["size"]["height"]) for k, v in d["pages"].items()}
    blocks, path = [], []

    def resolve(ref):
        _, kind, idx = ref.split("/")
        return d[kind][int(idx)]

    def emit(item, btype, **kw):
        prov = item.get("prov") or []
        page = prov[0]["page_no"] if prov else 1
        W, H = sizes[page]
        b = {"id": item["self_ref"].lstrip("#/").replace("/", "-"), "type": btype, "page": page,
             "order": len(blocks), "text": item.get("text", ""), "engine": engine}
        if prov:
            if len({p["page_no"] for p in prov}) > 1:
                stats["multi_page_prov_dropped_pages"] += 1
            same = [p for p in prov if p["page_no"] == page]
            if len(same) > 1:
                stats["multi_prov_unioned"] += 1
            b["box"] = union([to_box(p["bbox"], W, H) for p in same])
            b["boxSource"] = "engine"
        else:
            b["boxSource"] = "none"
        if path and btype not in ("heading", "title"):
            b["path"] = [p for p in path if p]
        b.update(kw)
        blocks.append(b)
        return b

    def walk(ref, layer):
        item = resolve(ref["$ref"])
        if item["self_ref"].startswith("#/groups/"):
            stats[f"group_{item['label']}_flattened"] += 1
            for c in item.get("children", []):
                walk(c, layer)
            return
        label = item["label"]
        btype = LABELS.get(label, "other")
        if btype == "other":
            stats[f"unmapped_label_{label}"] += 1
        if label.startswith("checkbox"):
            stats["checkbox_state_lost"] += 1
        kw = {}
        if btype == "heading":
            lvl = min(6, max(1, item.get("level", 1)))
            kw["level"] = lvl
            del path[lvl - 1:]
            path.extend([""] * (lvl - 1 - len(path)))
        if btype == "table":
            data = item["data"]
            page = item["prov"][0]["page_no"] if item.get("prov") else 1
            W, H = sizes[page]
            cells = []
            for c in data["table_cells"]:
                cell = {"row": c["start_row_offset_idx"], "col": c["start_col_offset_idx"], "text": c["text"],
                        "rowSpan": c["row_span"], "colSpan": c["col_span"],
                        "header": bool(c.get("column_header") or c.get("row_header"))}
                if c.get("row_header"):
                    stats["row_header_vs_col_header_lost"] += 1
                if c.get("row_section"):
                    stats["row_section_lost"] += 1
                if c.get("bbox"):
                    cell["box"] = to_box(c["bbox"], W, H)
                cells.append(cell)
            kw["cells"] = cells
            item = dict(item, text="\n".join(" | ".join(c["text"] for c in data["table_cells"]
                                                         if c["start_row_offset_idx"] == r)
                                             for r in range(data["num_rows"])))
        if btype == "figure":
            stats["picture_classification_or_image_dropped"] += bool(item.get("annotations") or item.get("image"))
        b = emit(item, btype, **kw)
        if layer == "furniture":
            stats["furniture_items"] += 1
        if btype == "heading":
            path.append(b["text"])
        for c in item.get("captions", []):
            emit(resolve(c["$ref"]), "caption")
            stats["caption_link_lost"] += 1
        for f in item.get("footnotes", []):
            emit(resolve(f["$ref"]), "footnote")
        linked = {x["$ref"] for k in ("captions", "footnotes") for x in item.get(k, [])}
        for c in item.get("children", []):
            if c["$ref"] in linked:
                continue
            if btype in ("figure", "table"):
                stats["text_inside_picture_or_table_dropped"] += 1
                continue
            walk(c, layer)

    for layer in ("furniture", "body"):
        for c in d[layer].get("children", []):
            walk(c, layer)
    for k in ("key_value_items", "form_items"):
        stats[f"{k}_not_walked"] += len(d.get(k, []))
    pages = []
    for p, (W, H) in sorted(sizes.items()):
        pg = {"page": p, "width": W, "height": H, "engine": engine}
        pc = (conf or {}).get("pages", {}).get(str(p))
        if pc and pc.get("mean_score") is not None:
            pg["confidence"] = round(min(1, max(0, pc["mean_score"])), 4)
        if pc:  # parse_score null + ocr_score set means no native text layer
            if pc.get("parse_score") is not None:
                pg["textLayer"] = "native"
            elif pc.get("ocr_score") is not None:
                pg["textLayer"] = "ocr"
        pages.append(pg)
    extra = {engine: {"docling_schema_version": d["version"], "confidence": conf}} if conf else {}
    return {"schema": "stirling.document", "version": "1.0",
            "source": {"file": (d.get("origin") or {}).get("filename", stem + ".pdf"), "pageCount": len(sizes)},
            "pages": pages, "blocks": blocks, "extra": extra}



def convert_with_stats(d, stem, conf, engine):
    """Returns (spec dict, mapping losses as notes)."""
    stats.clear()
    doc = convert(d, stem, conf, engine)
    return doc, [f"docling adapter: {k}={v}" for k, v in sorted(stats.items()) if v and not k.startswith("box_")]
