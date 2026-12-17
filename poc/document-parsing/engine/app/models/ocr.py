"""RapidOCR (PP-OCR det/cls/rec ONNX models shipped in the rapidocr wheel)."""
import numpy as np

from ..config import THREADS
from . import cached


def _engine():
    from rapidocr import RapidOCR
    return RapidOCR(params={"Global.log_level": "warning", "Global.return_word_box": True,
                            "EngineConfig.onnxruntime.intra_op_num_threads": THREADS})


def lines(img, scale):
    """Text lines with axis-aligned boxes in points, plus word boxes when RapidOCR gives them."""
    r = cached("rapidocr", _engine)(np.asarray(img))
    if r.boxes is None or r.txts is None:
        return []
    words = getattr(r, "word_results", None) or [None] * len(r.txts)
    out = []
    for quad, txt, score, wr in zip(r.boxes, r.txts, r.scores, words):
        q = np.asarray(quad, dtype=float) / scale
        ws = []
        for w in wr or []:
            try:
                wt, _ws, wq = w
                wq = np.asarray(wq, dtype=float) / scale
                ws.append({"text": wt, "box": [wq[:, 0].min(), wq[:, 1].min(), wq[:, 0].max(), wq[:, 1].max()]})
            except (TypeError, ValueError):
                continue
        out.append({"text": txt, "score": float(score), "words": ws,
                    "box": [q[:, 0].min(), q[:, 1].min(), q[:, 0].max(), q[:, 1].max()]})
    return out
