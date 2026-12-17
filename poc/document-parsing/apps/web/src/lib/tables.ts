import type { Block, Cell } from "../types";

export interface TableModel {
  rows: number;
  cols: number;
  grid: Array<Array<Cell | null>>;
  // Cells covered by another cell's span; HTML must skip them.
  covered: Set<string>;
}

export function tableModel(cells: Cell[]): TableModel {
  const rows = Math.max(0, ...cells.map((c) => c.row + (c.rowSpan ?? 1)));
  const cols = Math.max(0, ...cells.map((c) => c.col + (c.colSpan ?? 1)));
  const grid: Array<Array<Cell | null>> = Array.from({ length: rows }, () => Array(cols).fill(null));
  const covered = new Set<string>();
  for (const c of cells) {
    grid[c.row][c.col] = c;
    for (let r = c.row; r < c.row + (c.rowSpan ?? 1); r++) {
      for (let k = c.col; k < c.col + (c.colSpan ?? 1); k++) {
        if (r !== c.row || k !== c.col) covered.add(`${r}:${k}`);
      }
    }
  }
  return { rows, cols, grid, covered };
}

function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Spanned cells repeat nothing: the covered positions stay empty in the CSV.
export function tableToCsv(cells: Cell[]): string {
  const { grid } = tableModel(cells);
  return grid.map((row) => row.map((c) => csvField(c?.text ?? "")).join(",")).join("\r\n");
}

export function tableBlocks(blocks: Block[]): Block[] {
  return blocks.filter((b) => b.type === "table").sort((a, b) => a.order - b.order);
}
