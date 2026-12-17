"""Recursive XY-cut reading order over layout boxes (points, top-left origin)."""

HEAD = {"page_header"}
FOOT = {"page_footer", "footnote"}


def _gaps(spans, lo, hi, min_gap):
    """Return cut positions where no span covers [pos - min_gap/2, pos + min_gap/2]."""
    spans = sorted(spans); cuts = []; reach = lo
    for a, b in spans:
        if a - reach >= min_gap and reach > lo:
            cuts.append((reach + a) / 2)
        reach = max(reach, b)
    return cuts


def _split(idx, boxes, axis, cuts):
    groups = [[] for _ in range(len(cuts) + 1)]
    for i in idx:
        c = (boxes[i][axis] + boxes[i][axis + 2]) / 2
        groups[sum(1 for k in cuts if c > k)].append(i)
    return [g for g in groups if g]


def _vcuts(idx, boxes, W):
    return _gaps([(boxes[i][0], boxes[i][2]) for i in idx], 0, W, 0.012 * W)


def _vspans(idx, boxes, W):
    """Empty x intervals (gutters) between boxes, at least 1.2% of the width."""
    spans = sorted((boxes[i][0], boxes[i][2]) for i in idx); out = []; reach = None
    for a, b in spans:
        if reach is not None and a - reach >= 0.012 * W:
            out.append((reach, a))
        reach = b if reach is None else max(reach, b)
    return out


def _merge_columns(groups, boxes, W):
    """Rejoin adjacent bands that share a column gutter, so columns are read top to bottom."""
    out = []
    for g in groups:
        if out:
            a, b = _vspans(out[-1], boxes, W), _vspans(g, boxes, W)
            if any(min(x[1], y[1]) > max(x[0], y[0]) for x in a for y in b):
                out[-1] = out[-1] + g
                continue
        out.append(g)
    return out


def _cut(idx, boxes, W, H):
    if len(idx) <= 1:
        return list(idx)
    # Prefer a vertical cut (columns) when a clear gutter exists, else cut horizontally into bands.
    vx = _vcuts(idx, boxes, W)
    if vx:
        groups = _split(idx, boxes, 0, vx)
        if len(groups) > 1:
            return [k for g in groups for k in _cut(g, boxes, W, H)]
    hy = _gaps([(boxes[i][1], boxes[i][3]) for i in idx], 0, H, 0.002 * H)
    if hy:
        groups = _merge_columns(_split(idx, boxes, 1, hy), boxes, W)
        if len(groups) > 1:
            return [k for g in groups for k in _cut(g, boxes, W, H)]
    # Overlapping boxes with no clean cut: fall back to top-to-bottom, left-to-right.
    return sorted(idx, key=lambda i: (round(boxes[i][1] / 8), boxes[i][0]))


def xy_cut(boxes, labels, W, H):
    """boxes: [x0, y0, x1, y1] in points. Returns indices in reading order."""
    head = sorted([i for i, l in enumerate(labels) if l in HEAD], key=lambda i: (boxes[i][1], boxes[i][0]))
    foot = sorted([i for i, l in enumerate(labels) if l in FOOT], key=lambda i: (boxes[i][1], boxes[i][0]))
    body = [i for i in range(len(boxes)) if i not in head and i not in foot]
    return head + _cut(body, boxes, W, H) + foot
