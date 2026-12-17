// Ruled tables, pdfplumber style: snap and merge rules, find intersections, then cells.
import { area, center, contains, intersect, unionAll, type Rect } from './geometry.js';
import type { TableCellGeom, TableGeom } from './model.js';
import type { Edge, FilledRect } from './oplist.js';
import { isWhite } from './oplist.js';
import type { Word } from './text.js';
import { groupRows, joinLines, joinWords } from './words.js';

const SNAP = 2.5;
const JOIN = 3;

interface Seg {
  pos: number;
  a: number;
  b: number;
}

/** Snaps edges to shared positions and merges overlapping collinear pieces. */
function mergeEdges(edges: Edge[], orient: 'h' | 'v'): Seg[] {
  const segs = edges
    .filter((e) => e.orient === orient)
    .map((e) => (orient === 'h' ? { pos: e.y0, a: e.x0, b: e.x1 } : { pos: e.x0, a: e.y0, b: e.y1 }))
    .filter((s) => s.b - s.a >= 3)
    .sort((p, q) => p.pos - q.pos);
  const clusters: Seg[][] = [];
  for (const s of segs) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(s.pos - last[0].pos) <= SNAP) last.push(s);
    else clusters.push([s]);
  }
  const out: Seg[] = [];
  for (const cluster of clusters) {
    const pos = cluster.reduce((sum, s) => sum + s.pos, 0) / cluster.length;
    const sorted = cluster.sort((p, q) => p.a - q.a);
    let cur = { pos, a: sorted[0].a, b: sorted[0].b };
    for (const s of sorted.slice(1)) {
      if (s.a <= cur.b + JOIN) cur.b = Math.max(cur.b, s.b);
      else {
        out.push(cur);
        cur = { pos, a: s.a, b: s.b };
      }
    }
    out.push(cur);
  }
  return out;
}

export function countRules(edges: Edge[]): number {
  return mergeEdges(edges, 'h').length + mergeEdges(edges, 'v').length;
}

const covers = (segs: Seg[], pos: number, a: number, b: number) =>
  segs.some((s) => Math.abs(s.pos - pos) <= SNAP && s.a <= a + SNAP && s.b >= b - SNAP);

function snapValues(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) if (!out.length || v - out[out.length - 1] > SNAP) out.push(v);
  return out;
}

const indexOf = (grid: number[], v: number) => grid.findIndex((g) => Math.abs(g - v) <= SNAP);

export function cellText(words: Word[]): string {
  return joinLines(groupRows(words).map(joinWords));
}

export function findRuledTables(edges: Edge[], filled: FilledRect[], words: Word[]): TableGeom[] {
  const hs = mergeEdges(edges, 'h');
  const vs = mergeEdges(edges, 'v');
  const grids = hs.length >= 2 && vs.length >= 2 ? gridTables(hs, vs, filled, words) : [];
  return [...grids, ...rowRuledTables(hs, vs, filled, words, grids.map((t) => t.rect))];
}

function gridTables(hs: Seg[], vs: Seg[], filled: FilledRect[], words: Word[]): TableGeom[] {

  const points: Array<[number, number]> = [];
  for (const v of vs) {
    for (const h of hs) {
      if (h.pos >= v.a - SNAP && h.pos <= v.b + SNAP && v.pos >= h.a - SNAP && v.pos <= h.b + SNAP) points.push([v.pos, h.pos]);
    }
  }
  const key = (x: number, y: number) => `${Math.round(x)}:${Math.round(y)}`;
  const pointSet = new Set(points.map(([x, y]) => key(x, y)));
  const has = (x: number, y: number) => {
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) if (pointSet.has(key(x + dx, y + dy))) return true;
    return false;
  };

  // Smallest rectangle from each point whose four sides are ruled.
  const cells: Rect[] = [];
  for (const [x, y] of points) {
    const below = points.filter(([px, py]) => Math.abs(px - x) <= SNAP && py > y + SNAP).sort((p, q) => p[1] - q[1]);
    const right = points.filter(([px, py]) => Math.abs(py - y) <= SNAP && px > x + SNAP).sort((p, q) => p[0] - q[0]);
    let found: Rect | null = null;
    for (const [, by] of below) {
      if (!covers(vs, x, y, by)) break;
      for (const [rx] of right) {
        if (!covers(hs, y, x, rx)) break;
        if (has(rx, by) && covers(hs, by, x, rx) && covers(vs, rx, y, by)) {
          found = { x0: x, y0: y, x1: rx, y1: by };
          break;
        }
      }
      if (found) break;
    }
    if (found) cells.push(found);
  }
  if (cells.length < 2) return [];

  // Cells that share a corner belong to one table.
  const parent = cells.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const corners = new Map<string, number>();
  cells.forEach((c, i) => {
    for (const [x, y] of [[c.x0, c.y0], [c.x1, c.y0], [c.x0, c.y1], [c.x1, c.y1]] as const) {
      const k = key(x, y);
      const j = corners.get(k);
      if (j === undefined) corners.set(k, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, Rect[]>();
  cells.forEach((c, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), c]));

  const tables: TableGeom[] = [];
  for (const group of groups.values()) {
    const xs = snapValues(group.flatMap((c) => [c.x0, c.x1]));
    const ys = snapValues(group.flatMap((c) => [c.y0, c.y1]));
    const rows = ys.length - 1;
    const cols = xs.length - 1;
    if (rows < 2 || cols < 2) continue;
    const geoms: TableCellGeom[] = group.map((c) => {
      const row = indexOf(ys, c.y0);
      const col = indexOf(xs, c.x0);
      const inside = words.filter((w) => contains(c, ...center(w.rect), 0.5));
      return {
        row,
        col,
        rowSpan: Math.max(1, indexOf(ys, c.y1) - row),
        colSpan: Math.max(1, indexOf(xs, c.x1) - col),
        rect: c,
        text: cellText(inside),
        header: false,
      };
    });
    if (!geoms.some((g) => g.text)) continue;
    geoms.sort((a, b) => a.row - b.row || a.col - b.col);
    markHeader(geoms, words, filled);
    tables.push({ rect: unionAll(group), rows, cols, cells: geoms, ruled: true });
  }
  return tables;
}

/** Tables ruled only between rows: rows come from the rules, columns from header borders or text gaps. */
function rowRuledTables(hs: Seg[], vs: Seg[], filled: FilledRect[], words: Word[], taken: Rect[]): TableGeom[] {
  const free = hs.filter((h) => !taken.some((t) => h.pos >= t.y0 - SNAP && h.pos <= t.y1 + SNAP && h.a < t.x1 && h.b > t.x0));
  const stacks: Seg[][] = [];
  for (const h of free) {
    const stack = stacks.find((st) => {
      const last = st[st.length - 1];
      return Math.abs(last.a - h.a) <= 4 && Math.abs(last.b - h.b) <= 4 && h.pos - last.pos <= 120;
    });
    if (stack) stack.push(h);
    else stacks.push([h]);
  }
  const tables: TableGeom[] = [];
  for (const stack of stacks.filter((st) => st.length >= 3)) {
    const [a, b] = [stack[0].a, stack[0].b];
    const inRegion = words.filter((w) => {
      const [cx, cy] = center(w.rect);
      return cx >= a && cx <= b && cy >= stack[0].pos && cy <= stack[stack.length - 1].pos;
    });
    if (!inRegion.length) continue;
    const size = inRegion[0].size;
    let bands = stack.slice(1).map((h, i) => ({ y0: stack[i].pos, y1: h.pos }));
    const wordsIn = (y0: number, y1: number) => inRegion.filter((w) => center(w.rect)[1] > y0 && center(w.rect)[1] < y1);
    bands = bands.filter((band) => wordsIn(band.y0, band.y1).length || band.y1 - band.y0 >= size);
    while (bands.length && !wordsIn(bands[0].y0, bands[0].y1).length) bands.shift();
    while (bands.length && !wordsIn(bands[bands.length - 1].y0, bands[bands.length - 1].y1).length) bands.pop();
    if (bands.length < 2 || bands.some((band) => groupRows(wordsIn(band.y0, band.y1)).length > 4)) continue;

    const borders = snapValues(vs.filter((v) => v.pos > a + SNAP && v.pos < b - SNAP && bands.some((band) => v.a < band.y1 - SNAP && v.b > band.y0 + SNAP)).map((v) => v.pos));
    const xs = [a, ...(borders.length ? borders : textGaps(inRegion, size)), b];
    if (xs.length < 3) continue;
    // A band with text running across a column boundary is prose, not a row: it splits the table.
    const straddles = (band: { y0: number; y1: number }) =>
      wordsIn(band.y0, band.y1).some((w) => xs.slice(1, -1).some((x) => w.rect.x0 < x - 2 && w.rect.x1 > x + 2));
    let run: Array<{ y0: number; y1: number }> = [];
    for (const band of [...bands, null]) {
      if (band && !straddles(band)) {
        run.push(band);
        continue;
      }
      const table = run.length >= 2 ? bandTable(run, xs, inRegion, filled) : null;
      if (table) tables.push(table);
      run = [];
    }
  }
  return tables;
}

function bandTable(bands: Array<{ y0: number; y1: number }>, xs: number[], words: Word[], filled: FilledRect[]): TableGeom | null {
  const cells: TableCellGeom[] = [];
  bands.forEach((band, row) => {
    for (let col = 0; col < xs.length - 1; col++) {
      const rect = { x0: xs[col], y0: band.y0, x1: xs[col + 1], y1: band.y1 };
      cells.push({ row, col, rowSpan: 1, colSpan: 1, rect, text: cellText(words.filter((w) => contains(rect, ...center(w.rect)))), header: false });
    }
  });
  if (cells.filter((c) => c.text).length < 0.5 * cells.length) return null;
  markHeader(cells, words, filled);
  const rect = { x0: xs[0], y0: bands[0].y0, x1: xs[xs.length - 1], y1: bands[bands.length - 1].y1 };
  return { rect, rows: bands.length, cols: xs.length - 1, cells, ruled: true };
}

/** Column boundaries at the middle of empty vertical gaps in the text. */
function textGaps(words: Word[], size: number): number[] {
  const spans = words.map((w) => [w.rect.x0, w.rect.x1]).sort((p, q) => p[0] - q[0]);
  const out: number[] = [];
  let reach = spans[0][1];
  for (const [x0, x1] of spans.slice(1)) {
    if (x0 - reach >= Math.max(0.8 * size, 6)) out.push((x0 + reach) / 2);
    reach = Math.max(reach, x1);
  }
  return out;
}

function isShaded(rect: Rect, filled: FilledRect[]): boolean {
  return filled.some((f) => !isWhite(f.color) && f.color !== null && area(intersect(f.rect, rect) ?? { x0: 0, y0: 0, x1: 0, y1: 0 }) > 0.5 * area(rect));
}

/** First row is a header when it is bold or shaded while the body is not. */
function markHeader(cells: TableCellGeom[], words: Word[], filled: FilledRect[]): void {
  const boldShare = (row: number) => {
    const inRow = words.filter((w) => cells.some((c) => c.row === row && contains(c.rect, ...center(w.rect))));
    return inRow.length ? inRow.filter((w) => w.bold).length / inRow.length : 0;
  };
  const shaded = (row: number) => cells.filter((c) => c.row === row).every((c) => isShaded(c.rect, filled));
  const header = (boldShare(0) > 0.6 && boldShare(1) < 0.5) || (shaded(0) && !shaded(1));
  if (header) for (const c of cells) if (c.row === 0) c.header = true;
}
