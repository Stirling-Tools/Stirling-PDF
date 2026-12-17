// Recursive XY-cut reading order over lines, tables and figures.
import type { Rect } from './geometry.js';
import type { Gutter } from './model.js';

export interface OrderItem {
  rect: Rect;
}

interface Cut<T> {
  a: T[];
  b: T[];
  gap: number;
  lo: number;
  hi: number;
}

function cutsAlong<T extends OrderItem>(items: T[], axis: 'x' | 'y', minGap: number): Cut<T>[] {
  const lo = axis === 'x' ? 'x0' : 'y0';
  const hi = axis === 'x' ? 'x1' : 'y1';
  const sorted = [...items].sort((p, q) => p.rect[lo] - q.rect[lo]);
  const cuts: Cut<T>[] = [];
  let reach = sorted[0].rect[hi];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].rect[lo] - reach;
    if (gap >= minGap) cuts.push({ a: sorted.slice(0, i), b: sorted.slice(i), gap, lo: reach, hi: sorted[i].rect[lo] });
    reach = Math.max(reach, sorted[i].rect[hi]);
  }
  return cuts;
}

const spanOf = <T extends OrderItem>(items: T[]) => Math.max(...items.map((i) => i.rect.y1)) - Math.min(...items.map((i) => i.rect.y0));
const crossesGutter = (r: Rect, gutters: Gutter[]) => gutters.some((g) => r.x0 < g.x0 && r.x1 > g.x1);

/** Orders items top-to-bottom, left-to-right, keeping columns together. */
export function xyCut<T extends OrderItem>(items: T[], gutters: Gutter[], minColumnGap: number): T[] {
  if (items.length <= 1) return items;
  const height = spanOf(items);
  const vertical = cutsAlong(items, 'x', minColumnGap).sort((p, q) => q.gap - p.gap);
  const horizontal = cutsAlong(items, 'y', 0.01);
  // Columns win over rows only at a detected gutter; elsewhere (forms, label/value) rows come first.
  const atGutter = (c: Cut<T>) => gutters.some((g) => g.x1 > c.lo && g.x0 < c.hi);
  const tallV = vertical.find((c) => atGutter(c) && spanOf(c.a) >= 0.3 * height && spanOf(c.b) >= 0.3 * height);
  const pick = tallV ?? (horizontal.length ? null : vertical[0]);
  if (pick) return [...xyCut(pick.a, gutters, minColumnGap), ...xyCut(pick.b, gutters, minColumnGap)];
  if (horizontal.length) {
    // Prefer cutting next to something that spans a column gutter, such as a title.
    const spanning = horizontal.filter((c) => {
      const above = c.a.reduce((p, q) => (q.rect.y1 > p.rect.y1 ? q : p));
      return crossesGutter(above.rect, gutters) || crossesGutter(c.b[0].rect, gutters);
    });
    const pool = spanning.length ? spanning : horizontal;
    const best = pool.reduce((p, q) => (q.gap > p.gap ? q : p));
    return [...xyCut(best.a, gutters, minColumnGap), ...xyCut(best.b, gutters, minColumnGap)];
  }
  return [...items].sort((p, q) => p.rect.y0 - q.rect.y0 || p.rect.x0 - q.rect.x0);
}
