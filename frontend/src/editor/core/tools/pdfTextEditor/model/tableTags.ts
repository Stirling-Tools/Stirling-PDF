/**
 * Table structure as accessibility tags see it: each cell a header (TH) or
 * data (TD) cell at a grid position, ISO 32000-1 14.8.4.3.4 and the Table
 * attributes of 14.8.5.7.
 */

export const TABLE_CELL_TYPES = ["TH", "TD"] as const;
export type TableCellType = (typeof TABLE_CELL_TYPES)[number];

/** What a header cell heads: /Scope. */
export const HEADER_SCOPES = ["Column", "Row", "Both"] as const;
export type HeaderScope = (typeof HEADER_SCOPES)[number];

export function isTableCellType(type: string | null): type is TableCellType {
  return type === "TH" || type === "TD";
}

export function isHeaderScope(name: string | null): name is HeaderScope {
  return HEADER_SCOPES.some((scope) => scope === name);
}

export interface CellTag {
  type: TableCellType;
  /** Null for a data cell, and for a header whose scope is unset. */
  scope: HeaderScope | null;
}

export const DATA_CELL: CellTag = { type: "TD", scope: null };

export function sameCellTag(a: CellTag, b: CellTag): boolean {
  return a.type === b.type && a.scope === b.scope;
}

export interface CellSpan {
  rowSpan: number;
  colSpan: number;
}

export interface CellPlace extends CellSpan {
  row: number;
  col: number;
}

/** A cell's place in the grid and its tag. */
export interface TableCellTags extends CellPlace, CellTag {}

/** A table's grid, its cells in row order. */
export interface TableGrid<Cell extends CellPlace = TableCellTags> {
  rows: number;
  cols: number;
  cells: Cell[];
}

/**
 * The widest a cell may span, as HTML caps colspan: a file's /ColSpan is not
 * bounded by anything else, and laying out a huge one would hang the open.
 */
const MAX_COL_SPAN = 1000;

/**
 * Lay cells out on the grid as the table's rows list them, each row's cells
 * left to right skipping positions a span from a row above covers: the way
 * HTML lays out a table, which /RowSpan and /ColSpan follow. As HTML does, a
 * row span stops at the last row and a column span at MAX_COL_SPAN.
 */
export function placeCells<Cell extends CellSpan>(
  rows: readonly (readonly Cell[])[],
): TableGrid<Cell & CellPlace> {
  const taken = new Set<string>();
  const at = (row: number, col: number) => `${row}:${col}`;
  const cells: (Cell & CellPlace)[] = [];
  let cols = 0;
  let height = rows.length;
  rows.forEach((rowCells, row) => {
    let col = 0;
    for (const cell of rowCells) {
      while (taken.has(at(row, col))) col++;
      const rowSpan = clamp(cell.rowSpan, rows.length - row);
      const colSpan = clamp(cell.colSpan, MAX_COL_SPAN);
      for (let r = row; r < row + rowSpan; r++) {
        for (let c = col; c < col + colSpan; c++) taken.add(at(r, c));
      }
      cells.push({ ...cell, row, col, rowSpan, colSpan });
      col += colSpan;
      cols = Math.max(cols, col);
      height = Math.max(height, row + rowSpan);
    }
  });
  return { rows: height, cols, cells };
}

function clamp(span: number, most: number): number {
  return Math.min(Math.max(1, span), most);
}

/** Which of the first row and first column are headers. */
export interface TableHeaders {
  row: boolean;
  column: boolean;
}

/**
 * Whether the first row, and the first column, are all header cells. The
 * corner cell belongs to whichever the other cells say, so it does not decide
 * either: a table with a header row and a header column has one corner.
 */
export function tableHeaders(cells: readonly TableCellTags[]): TableHeaders {
  const allHeaders = (line: readonly TableCellTags[], corner: boolean) => {
    const rest = line.filter((cell) => !(cell.row === 0 && cell.col === 0));
    if (rest.length > 0) return rest.every((cell) => cell.type === "TH");
    return (
      corner && line.length > 0 && line.every((cell) => cell.type === "TH")
    );
  };
  return {
    row: allHeaders(
      cells.filter((cell) => cell.row === 0),
      true,
    ),
    column: allHeaders(
      cells.filter((cell) => cell.col === 0),
      true,
    ),
  };
}

/**
 * The tags the first row's and first column's cells take for `headers`, by
 * index into `cells`; every other cell keeps its own. A cell heading both is
 * a column header: it sits over the row headers.
 */
export function headerTags(
  cells: readonly TableCellTags[],
  headers: TableHeaders,
): Map<number, CellTag> {
  const tags = new Map<number, CellTag>();
  cells.forEach((cell, index) => {
    if (cell.row !== 0 && cell.col !== 0) return;
    if (headers.row && cell.row === 0) {
      tags.set(index, { type: "TH", scope: "Column" });
    } else if (headers.column && cell.col === 0) {
      tags.set(index, { type: "TH", scope: "Row" });
    } else {
      tags.set(index, DATA_CELL);
    }
  });
  return tags;
}

/** A table's cell as the editor shows it. */
export interface TaggedTableCell extends TableCellTags {
  /** Stable for the session, among the table's cells. */
  key: string;
}

/** Why a table's cells cannot be retagged: "unaddressed" when it owns no content the save can find it by. */
export type TableEditBlocker = "encrypted" | "unreadable" | "unaddressed";

/** A tagged table, the session's edits applied. */
export interface TaggedTable extends TableGrid<TaggedTableCell> {
  /** Stable for the session. */
  key: string;
  /** True for a table the session tagged, which the save adds. */
  added: boolean;
  /** Index into `cells` of the cell holding the content asked about; null when it is in none, such as a caption. */
  cell: number | null;
  cannotEdit: TableEditBlocker | null;
}
