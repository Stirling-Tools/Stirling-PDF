"""Layout detectors: docling heron (RT-DETR) and PaddlePaddle PP-DocLayout (plus-L, V2 with order)."""
import json

import numpy as np
import yaml
from PIL import Image

from ..config import MODELS
from ..geometry import contained, iou
from . import cached, session

HERON_MAP = {"caption": "caption", "footnote": "footnote", "formula": "formula", "list_item": "list_item",
             "page_footer": "page_footer", "page_header": "page_header", "picture": "figure",
             "section_header": "heading", "table": "table", "text": "paragraph", "title": "title",
             "document_index": "table", "code": "code", "checkbox_selected": "checkbox",
             "checkbox_unselected": "checkbox", "form": "form_field", "key_value_region": "key_value"}
PP_MAP = {"abstract": "paragraph", "algorithm": "code", "aside_text": "paragraph", "chart": "figure",
          "content": "paragraph", "display_formula": "formula", "formula": "formula", "doc_title": "title",
          "figure_title": "caption", "footer": "page_footer", "footer_image": "page_footer",
          "footnote": "footnote", "vision_footnote": "footnote", "formula_number": "other", "header": "page_header",
          "header_image": "page_header", "image": "figure", "seal": "figure", "inline_formula": "formula",
          "number": "page_number", "paragraph_title": "heading", "reference": "paragraph",
          "reference_content": "paragraph", "table": "table", "text": "paragraph", "vertical_text": "paragraph"}


def dedupe(dets):
    """Drop boxes that overlap a higher-scoring one (IoU>0.5) or sit mostly (80%) inside one."""
    keep = []
    for d in sorted(dets, key=lambda d: -d["score"]):
        if any(iou(d["box"], k["box"]) > 0.5 or contained(d["box"], k["box"]) > 0.8 for k in keep):
            continue
        keep.append(d)
    return keep


class Heron:
    engine = "layout-heron"

    def __init__(self):
        self.s = session(MODELS / "heron" / "model.onnx")
        self.labels = json.loads((MODELS / "heron" / "config.json").read_text())["id2label"]

    def detect(self, img, scale, thr=0.3):
        """img rendered at `scale` px/pt; returns dets with boxes in points."""
        x = np.asarray(img.resize((640, 640), Image.BILINEAR), dtype=np.uint8).transpose(2, 0, 1)[None]
        sizes = np.array([[img.width, img.height]], dtype=np.int64)
        labels, boxes, scores = self.s.run(None, {"images": x, "orig_target_sizes": sizes})
        out = []
        for l, b, s in zip(labels[0], boxes[0], scores[0]):
            if s < thr:
                continue
            lab = self.labels[str(int(l))]
            out.append({"label": lab, "type": HERON_MAP.get(lab, "other"), "score": float(s),
                        "box": [float(v) / scale for v in b]})
        return dedupe(out)


class Paddle:
    def __init__(self, name, engine, thr=0.5):
        self.engine = engine
        self.s = session(MODELS / name / "inference.onnx")
        self.labels = yaml.safe_load((MODELS / name / "inference.yml").read_text())["label_list"]
        self.thr = thr

    def detect(self, img, scale):
        """800x800 bicubic, x/255. V2 adds order columns 6 and 7; result is sorted by them."""
        x = (np.asarray(img.resize((800, 800), Image.BICUBIC), dtype=np.float32) / 255.0).transpose(2, 0, 1)[None]
        out = self.s.run(None, {"im_shape": np.array([[800, 800]], np.float32), "image": x,
                                "scale_factor": np.array([[800 / img.height, 800 / img.width]], np.float32)})[0]
        out = out[out[:, 1] >= self.thr]
        dets = []
        for r in out:
            lab = self.labels[int(r[0])]
            d = {"label": lab, "type": PP_MAP.get(lab, "other"), "score": float(r[1]),
                 "box": [float(v) / scale for v in r[2:6]]}
            if out.shape[1] >= 8:
                d["key"] = (float(r[6]), float(r[7]))
            dets.append(d)
        if out.shape[1] >= 8:
            dets.sort(key=lambda d: d["key"])
            for i, d in enumerate(dets):
                d["rank"] = i
            return dets
        return dedupe(dets)


def heron():
    return cached("heron", Heron)


def pp_plus():
    return cached("pp_plus", lambda: Paddle("ppdlplusl", "layout-pp"))


def pp_v2():
    return cached("pp_v2", lambda: Paddle("ppdlv2", "order-pp"))


def get(name):
    return pp_plus() if name == "pp" else heron()
