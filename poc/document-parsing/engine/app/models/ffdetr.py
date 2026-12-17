"""FFDetr (RF-DETR) form-field detector, ported from Stirling's OnnxFormDetector + RfDetr decoder."""
import numpy as np
from PIL import Image

from ..config import MODELS
from ..geometry import iou
from . import cached, session

N = 1024
CLASSES = ["text", "checkbox", "signature"]  # catalogue classFieldTypes for text, choice, signature
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


class FFDetr:
    def __init__(self):
        self.s = session(MODELS / "ffdetr" / "ffdetr-int8.onnx")
        self.input = self.s.get_inputs()[0].name
        self.outputs = [o.name for o in self.s.get_outputs()]

    def detect(self, img, scale, thr=0.3, nms_iou=0.45):
        """Stretch to 1024, RGB, ImageNet norm. Returns dets with boxes in points."""
        a = np.asarray(img.resize((N, N), Image.BILINEAR), dtype=np.float32) / 255.0
        x = ((a - MEAN) / STD).transpose(2, 0, 1)[None].astype(np.float32)
        out = dict(zip(self.outputs, self.s.run(None, {self.input: x})))
        boxes, logits = out["dets"][0], out["labels"][0]  # by name: both are [300, 4]
        sx, sy = N / img.width, N / img.height
        probs = 1 / (1 + np.exp(-logits[:, :len(CLASSES)]))  # drop the trailing no-object column
        dets = []
        for q in range(min(len(boxes), len(probs))):
            c = int(probs[q].argmax()); s = float(probs[q, c])
            if s < thr:
                continue
            cx, cy, w, h = (boxes[q] * N).tolist()
            x0 = max(0.0, min((cx - w / 2) / sx, img.width)); y0 = max(0.0, min((cy - h / 2) / sy, img.height))
            ow = max(0.0, min(w / sx, img.width - x0)); oh = max(0.0, min(h / sy, img.height - y0))
            if ow <= 0 or oh <= 0:
                continue
            dets.append({"kind": CLASSES[c], "score": s, "box": [v / scale for v in (x0, y0, x0 + ow, y0 + oh)]})
        keep = []  # class-agnostic NMS, as the catalogue entry says
        for d in sorted(dets, key=lambda d: -d["score"]):
            if all(iou(d["box"], k["box"]) <= nms_iou for k in keep):
                keep.append(d)
        return keep


def render_scale(page):
    """Stirling renders so the long side is about 1024 px, dpi clamped to 36..300."""
    dpi = max(36, min(300, round(72 * N / max(page.width, page.height))))
    return dpi / 72


def ffdetr():
    return cached("ffdetr", FFDetr)
