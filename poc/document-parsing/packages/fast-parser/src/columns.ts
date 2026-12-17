// Column gutters (vertical whitespace bands) and line building that respects them.
import type { Gutter, Line } from './model.js';
import type { Word } from './text.js';
import { groupRows, makeLine } from './words.js';

/** Finds vertical whitespace bands that separate text on both sides across many rows. */
export function findGutters(words: Word[], bodySize: number, pageHeight: number): Gutter[] {
  const rows = groupRows(words.filter((w) => w.upright));
  const whole = guttersIn(rows, bodySize, pageHeight);
  if (whole.length) return whole;
  // A full-width title above an image can block every gutter; retry per block between big gaps.
  // Each block's gutters reach to the next block, so rows left out (such as the footer band) still split.
  const blocks = blocksOf(rows, bodySize);
  return blocks.flatMap((block, i) =>
    guttersIn(block, bodySize, pageHeight).map((g) => ({
      ...g,
      y0: i ? blocks[i - 1][blocks[i - 1].length - 1][0].baseline : -Infinity,
      y1: i < blocks.length - 1 ? blocks[i + 1][0][0].baseline - 1 : Infinity,
    })),
  );
}

function blocksOf(rows: Word[][], bodySize: number): Word[][][] {
  const blocks: Word[][][] = [];
  for (const row of rows) {
    const last = blocks[blocks.length - 1];
    const prev = last?.[last.length - 1];
    if (prev && row[0].baseline - prev[0].baseline <= 4 * bodySize) last.push(row);
    else blocks.push([row]);
  }
  return blocks;
}

function guttersIn(rows: Word[][], bodySize: number, pageHeight: number): Gutter[] {
  if (rows.length < 6) return [];
  const minX = Math.floor(Math.min(...rows.flat().map((w) => w.rect.x0)));
  const maxX = Math.ceil(Math.max(...rows.flat().map((w) => w.rect.x1)));
  const span = maxX - minX;
  if (span <= 0) return [];
  const coverage = new Array<number>(span + 1).fill(0);
  for (const row of rows) {
    const hit = new Uint8Array(span + 1);
    for (const w of row) for (let x = Math.max(0, Math.floor(w.rect.x0) - minX); x <= Math.min(span, Math.ceil(w.rect.x1) - minX); x++) hit[x] = 1;
    hit.forEach((h, i) => (coverage[i] += h));
  }
  const allowance = Math.floor(rows.length * 0.1);
  const minWidth = Math.max(8, 0.8 * bodySize);
  const gutters: Gutter[] = [];
  let start = -1;
  for (let i = 0; i <= span; i++) {
    const open = coverage[i] <= allowance;
    if (open && start < 0) start = i;
    if ((!open || i === span) && start >= 0) {
      const end = open ? i : i - 1;
      if (start > 0 && end < span && end - start + 1 >= minWidth) gutters.push({ x0: minX + start, x1: minX + end + 1 });
      start = -1;
    }
  }
  return gutters.filter((g) => validGutter(g, rows, span, pageHeight));
}

function validGutter(g: Gutter, rows: Word[][], span: number, pageHeight: number): boolean {
  const reach = span * 0.35;
  const left = rows.filter((r) => r.some((w) => w.rect.x1 <= g.x0 + 1 && w.rect.x1 >= g.x0 - reach));
  const right = rows.filter((r) => r.some((w) => w.rect.x0 >= g.x1 - 1 && w.rect.x0 <= g.x1 + reach));
  const need = Math.max(3, Math.floor(rows.length * 0.2));
  const extent = (rs: Word[][]) => (rs.length ? rs[rs.length - 1][0].baseline - rs[0][0].baseline : 0);
  if (left.length < need || right.length < need || extent(left) < 0.1 * pageHeight || extent(right) < 0.1 * pageHeight) return false;
  // Prose columns run up to the gutter; label/value layouts leave a ragged gap before it.
  const minX = Math.min(...left.flatMap((r) => r.map((w) => w.rect.x0)));
  const gaps = left.map((r) => g.x0 - Math.max(...r.filter((w) => w.rect.x1 <= g.x0 + 1).map((w) => w.rect.x1))).sort((a, b) => a - b);
  return gaps[gaps.length >> 1] <= 0.25 * Math.max(1, g.x0 - minX);
}

/** Column bounds between gutters, used to judge how full a line is. */
export function columnBounds(gutters: Gutter[], minX: number, maxX: number): Array<[number, number]> {
  const edges = [minX, ...gutters.flatMap((g) => [g.x0, g.x1]), maxX];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < edges.length; i += 2) out.push([edges[i], edges[i + 1]]);
  return out;
}

/** Rows of words become lines, split at any gutter the row leaves empty. */
export function buildLines(words: Word[], gutters: Gutter[]): Line[] {
  const upright = words.filter((w) => w.upright);
  if (!upright.length) return words.map((w) => makeLine([w], w.rect.x1 - w.rect.x0));
  const minX = Math.min(...upright.map((w) => w.rect.x0));
  const maxX = Math.max(...upright.map((w) => w.rect.x1));
  const bounds = columnBounds(gutters, minX, maxX);
  const lines: Line[] = [];
  for (const row of groupRows(upright)) {
    let pieces: Word[][] = [row];
    const y = row[0].baseline;
    for (const g of gutters.filter((g) => g.y0 === undefined || (y >= g.y0 && y <= g.y1!))) {
      pieces = pieces.flatMap((p) => {
        const crosses = p.some((w) => w.rect.x0 < g.x1 - 1 && w.rect.x1 > g.x0 + 1);
        if (crosses) return [p];
        const l = p.filter((w) => w.rect.x1 <= g.x0 + 1);
        const r = p.filter((w) => w.rect.x0 >= g.x1 - 1);
        return [l, r].filter((x) => x.length);
      });
    }
    for (const piece of pieces) {
      const x0 = piece[0].rect.x0;
      const x1 = piece[piece.length - 1].rect.x1;
      const col = bounds.find(([a, b]) => x0 >= a - 2 && x1 <= b + 2);
      lines.push(makeLine(piece, col ? col[1] - col[0] : maxX - minX));
    }
  }
  for (const w of words.filter((w) => !w.upright)) lines.push(makeLine([w], w.rect.x1 - w.rect.x0));
  return lines;
}
