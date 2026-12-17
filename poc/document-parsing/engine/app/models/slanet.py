"""SLANet_plus table structure: HTML tokens plus a box per cell."""
import numpy as np
import yaml
from PIL import Image

from ..config import MODELS
from . import cached, session


class SLANet:
    def __init__(self):
        self.s = session(MODELS / "slanet" / "inference.onnx")
        chars = list(yaml.safe_load((MODELS / "slanet" / "inference.yml").read_text())["PostProcess"]["character_dict"])
        if "<td></td>" not in chars:
            chars.append("<td></td>")  # merge_no_span_structure
        if "<td>" in chars:
            chars.remove("<td>")
        self.chars = ["sos"] + chars + ["eos"]

    def run(self, crop):
        """BGR, long side 488, ImageNet norm, pad to 488. Returns tokens and cell boxes in crop px."""
        w, h = crop.size; r = 488 / max(w, h)
        im = crop.resize((max(1, int(w * r)), max(1, int(h * r))), Image.BILINEAR)
        a = np.asarray(im, dtype=np.float32)[:, :, ::-1] / 255.0
        a = (a - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
        pad = np.zeros((488, 488, 3), np.float32); pad[:a.shape[0], :a.shape[1]] = a
        loc, prob = (o[0] for o in self.s.run(None, {"x": pad.transpose(2, 0, 1)[None]}))
        tokens, boxes = [], []
        for i, c in enumerate(prob.argmax(1)):
            t = self.chars[int(c)]
            if t == "eos" and i > 0:
                break
            if t == "sos":
                continue
            tokens.append(t)
            if t in ("<td>", "<td", "<td></td>"):
                bb = loc[i].copy() * max(w, h)  # normalised to the padded square
                boxes.append([float(bb[0::2].min()), float(bb[1::2].min()), float(bb[0::2].max()), float(bb[1::2].max())])
        return tokens, boxes


def to_cells(tokens, boxes):
    """Walk the HTML tokens; an occupancy grid makes spans shift later cells."""
    cells, occ, row, bi, cur, in_head = [], set(), -1, 0, None, False
    for t in tokens:
        if t == "<thead>":
            in_head = True
        elif t == "</thead>":
            in_head = False
        elif t == "<tr>":
            row += 1
        elif t in ("<td>", "<td", "<td></td>"):
            cur = {"rs": 1, "cs": 1, "box": boxes[bi] if bi < len(boxes) else None, "head": in_head}; bi += 1
            if t != "<td":
                cells.append(_place(cur, row, occ))
        elif cur is not None and "colspan" in t:
            cur["cs"] = int(t.split('"')[1])
        elif cur is not None and "rowspan" in t:
            cur["rs"] = int(t.split('"')[1])
        elif t == ">" and cur is not None:
            cells.append(_place(cur, row, occ))
    return cells


def _place(cur, row, occ):
    row = max(row, 0); col = 0
    while (row, col) in occ:
        col += 1
    for r in range(row, row + cur["rs"]):
        for c in range(col, col + cur["cs"]):
            occ.add((r, c))
    return {"row": row, "col": col, "rowSpan": cur["rs"], "colSpan": cur["cs"], "header": cur["head"], "px": cur["box"]}


def slanet():
    return cached("slanet", SLANet)
