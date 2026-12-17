// Borderless tables: 3+ consecutive rows whose word segments line up in shared columns.
import { unionAll, type Rect } from './geometry.js';
import type { TableCellGeom, TableGeom } from './model.js';
import type { Word } from './text.js';
import { cellText } from './tables-ruled.js';
import { groupRows } from './words.js';

interface Segment {
  words: Word[];
  x0: number;
  x1: number;
}

interface Row {
  segments: Segment[];
  baseline: number;
  size: number;
}

const NUMERIC = /^[\s$\u20AC\u00A3\u00A5%()+\-.,\d]*\d[\s$\u20AC\u00A3\u00A5%()+\-.,\d]*$/;

/** Splits a row wherever the gap between words exceeds about one em. */
function segmentRow(words: Word[]): Segment[] {
  const segs: Segment[] = [];
  for (const w of words) {
    const last = segs[segs.length - 1];
    if (last && w.rect.x0 - last.x1 <= Math.max(0.9 * w.size, 4)) {
      last.words.push(w);
      last.x1 = Math.max(last.x1, w.rect.x1);
    } else {
      segs.push({ words: [w], x0: w.rect.x0, x1: w.rect.x1 });
    }
  }
  return segs;
}

/** Column intervals: the x-projection of all segments, split at empty gaps. */
function columnsOf(rows: Row[], minGap: number): Array<[number, number]> {
  const spans = rows.flatMap((r) => r.segments.map((s) => [s.x0, s.x1] as [number, number])).sort((a, b) => a[0] - b[0]);
  const cols: Array<[number, number]> = [];
  for (const [a, b] of spans) {
    const last = cols[cols.length - 1];
    if (last && a - last[1] < minGap) last[1] = Math.max(last[1], b);
    else cols.push([a, b]);
  }
  return cols;
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : 0);

/** Text in a column, one entry per row that has some. */
function columnCells(rows: Row[], [a, b]: [number, number]): Segment[][] {
  return rows
    .map((r) => r.segments.filter((s) => (s.x0 + s.x1) / 2 >= a - 1 && (s.x0 + s.x1) / 2 <= b + 1))
    .filter((ss) => ss.length);
}

/** A column of wrapped text: wide, lines run nearly edge to edge, several words each. */
function isProse(cells: Segment[][], [a, b]: [number, number], size: number): boolean {
  const width = b - a;
  if (!cells.length || width < 10 * size) return false;
  const fill = median(cells.map((ss) => (Math.max(...ss.map((s) => s.x1)) - Math.min(...ss.map((s) => s.x0))) / width));
  const words = median(cells.map((ss) => ss.reduce((n, s) => n + s.words.length, 0)));
  return fill >= 0.75 && words >= 4;
}

// Side-by-side text columns line up like a table; real tables hold at most one prose column.
function looksLikeTextColumns(rows: Row[], cols: Array<[number, number]>): boolean {
  const size = rows[0].size;
  const cells = cols.map((c) => columnCells(rows, c));
  const prose = cols.map((c, i) => isProse(cells[i], c, size));
  const count = prose.filter(Boolean).length;
  if (count >= 2) return true;
  if (count === 0) return false;
  const total = cols[cols.length - 1][1] - cols[0][0];
  const proseWidth = cols.reduce((w, [a, b], i) => w + (prose[i] ? b - a : 0), 0);
  const others = cells.filter((_, i) => !prose[i]).flat().map((ss) => ss.flatMap((s) => s.words.map((w) => w.text)).join(' '));
  const numeric = others.filter((t) => NUMERIC.test(t)).length / Math.max(1, others.length);
  return proseWidth >= 0.5 * total && numeric < 0.5;
}

function accept(rows: Row[], cols: Array<[number, number]>): boolean {
  if (rows.length < 3 || cols.length < 2) return false;
  if (looksLikeTextColumns(rows, cols)) return false;
  const wordsPerCell = rows.flatMap((r) => r.segments.map((s) => s.words.length)).sort((a, b) => a - b);
  if (wordsPerCell[wordsPerCell.length >> 1] > 5) return false;
  const filled = rows.filter((r) => r.segments.length >= Math.min(2, cols.length)).length;
  if (filled / rows.length < 0.6) return false;
  if (cols.length >= 3) return true;
  // Two columns only count when the right one is numbers, so two-column prose stays prose.
  const lastCol = rows.slice(1).map((r) => r.segments.filter((s) => s.x0 >= cols[1][0] - 1).map((s) => s.words.map((w) => w.text).join(' ')).join(' '));
  return lastCol.filter((t) => NUMERIC.test(t)).length / Math.max(1, lastCol.length) >= 0.6;
}

function buildTable(rows: Row[], cols: Array<[number, number]>): TableGeom {
  const cells: TableCellGeom[] = [];
  rows.forEach((row, r) => {
    cols.forEach(([a, b], c) => {
      const words = row.segments.filter((s) => (s.x0 + s.x1) / 2 >= a - 1 && (s.x0 + s.x1) / 2 <= b + 1).flatMap((s) => s.words);
      if (!words.length) return;
      cells.push({ row: r, col: c, rowSpan: 1, colSpan: 1, rect: unionAll(words.map((w) => w.rect)), text: cellText(words), header: false });
    });
  });
  const boldRow = (r: number) => {
    const ws = rows[r].segments.flatMap((s) => s.words);
    return ws.length > 0 && ws.every((w) => w.bold);
  };
  if (boldRow(0) && !boldRow(1)) for (const c of cells) if (c.row === 0) c.header = true;
  const rect: Rect = unionAll(cells.map((c) => c.rect));
  return { rect, rows: rows.length, cols: cols.length, cells, ruled: false };
}

export function findTextTables(words: Word[]): TableGeom[] {
  const rows: Row[] = groupRows(words.filter((w) => w.upright)).map((ws) => ({
    segments: segmentRow(ws),
    baseline: ws[0].baseline,
    size: ws[0].size,
  }));
  const tables: TableGeom[] = [];
  let group: Row[] = [];
  const flush = () => {
    if (group.length >= 3) {
      const size = group[0].size;
      const cols = columnsOf(group, Math.max(0.5 * size, 3));
      if (accept(group, cols)) tables.push(buildTable(group, cols));
    }
    group = [];
  };
  for (const row of rows) {
    if (row.segments.length < 2) {
      flush();
      continue;
    }
    const prev = group[group.length - 1];
    const near = prev && row.baseline - prev.baseline <= 2.6 * Math.max(prev.size, row.size);
    const sameSize = prev && Math.abs(prev.size - row.size) <= 0.2 * prev.size;
    if (prev && (!near || !sameSize || columnsOf([...group, row], Math.max(0.5 * row.size, 3)).length < 2)) flush();
    group.push(row);
  }
  flush();
  return tables;
}
