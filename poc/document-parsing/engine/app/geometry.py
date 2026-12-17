"""Box maths on [x0, y0, x1, y1] lists."""


def inter(a, b):
    return max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))


def area(a):
    return max(0, a[2] - a[0]) * max(0, a[3] - a[1])


def iou(a, b):
    i = inter(a, b); u = area(a) + area(b) - i
    return i / u if u > 0 else 0.0


def contained(a, b):
    """Share of a that lies inside b."""
    ar = area(a)
    return inter(a, b) / ar if ar > 0 else 0.0


def union(boxes):
    return [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]


def clamp01(v):
    return min(1.0, max(0.0, float(v)))


def to_spec_box(pt, W, H):
    """Points (top-left) to the spec's 0-1 box, clamped."""
    x0, y0, x1, y1 = max(0, pt[0]), max(0, pt[1]), min(W, pt[2]), min(H, pt[3])
    left, top = clamp01(x0 / W), clamp01(y0 / H)
    return {"left": round(left, 5), "top": round(top, 5),
            "width": round(clamp01(max(0, x1 - x0) / W), 5), "height": round(clamp01(max(0, y1 - y0) / H), 5)}


def from_spec_box(b, W, H):
    return [b["left"] * W, b["top"] * H, (b["left"] + b["width"]) * W, (b["top"] + b["height"]) * H]
