import type { Block, Box, Cell } from "../types";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

// Spec boxes are 0-1 of the displayed page, top-left origin.
export function toRect(box: Box, pageW: number, pageH: number): Rect {
  const left = clamp01(box.left);
  const top = clamp01(box.top);
  const width = Math.min(clamp01(box.width), 1 - left);
  const height = Math.min(clamp01(box.height), 1 - top);
  return { x: left * pageW, y: top * pageH, width: width * pageW, height: height * pageH };
}

export function centre(r: Rect): { x: number; y: number } {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

function gridSize(cells: Cell[]): { rows: number; cols: number } {
  let rows = 0;
  let cols = 0;
  for (const c of cells) {
    rows = Math.max(rows, c.row + (c.rowSpan ?? 1));
    cols = Math.max(cols, c.col + (c.colSpan ?? 1));
  }
  return { rows, cols };
}

// Uses each cell's own box, else splits the table box evenly by row and column.
export function cellRects(block: Block, pageW: number, pageH: number): Array<Rect & { cell: Cell }> {
  const cells = block.cells ?? [];
  if (!cells.length || !block.box) return [];
  const table = toRect(block.box, pageW, pageH);
  const { rows, cols } = gridSize(cells);
  const cw = table.width / Math.max(1, cols);
  const ch = table.height / Math.max(1, rows);
  return cells.map((cell) => {
    if (cell.box) return { ...toRect(cell.box, pageW, pageH), cell };
    return {
      x: table.x + cell.col * cw,
      y: table.y + cell.row * ch,
      width: (cell.colSpan ?? 1) * cw,
      height: (cell.rowSpan ?? 1) * ch,
      cell,
    };
  });
}

// Lines joining block centres in reading order; only blocks with boxes count.
export function orderSegments(blocks: Block[], pageW: number, pageH: number): Segment[] {
  const pts = blocks.filter((b) => b.box).map((b) => centre(toRect(b.box!, pageW, pageH)));
  return pts.slice(1).map((p, i) => ({ x1: pts[i].x, y1: pts[i].y, x2: p.x, y2: p.y }));
}

// Sorts by an explicit id sequence when given, else by block.order.
export function inReadingOrder(blocks: Block[], sequence?: string[]): Block[] {
  if (!sequence?.length) return [...blocks].sort((a, b) => a.order - b.order);
  const rank = new Map(sequence.map((id, i) => [id, i]));
  return blocks.filter((b) => rank.has(b.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
}

export function labelPosition(r: Rect, chipH: number): { x: number; y: number } {
  const above = r.y - chipH - 1;
  return { x: r.x, y: above >= 0 ? above : r.y + 1 };
}

export function scrollOffsetFor(pageTop: number, pageHeightPx: number, box?: Box, margin = 80): number {
  const inPage = box ? clamp01(box.top) * pageHeightPx : 0;
  return Math.max(0, pageTop + inPage - margin);
}
