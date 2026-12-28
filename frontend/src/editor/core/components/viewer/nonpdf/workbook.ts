import { read, utils, type WorkSheet } from "@e965/xlsx";
import type { CellRange } from "@editor/components/viewer/nonpdf/DataGrid";

export interface SheetCell {
  text: string;
  numeric: boolean;
  formula?: string;
}

/** Plain data, so it survives the trip out of the worker. */
export interface SheetData {
  name: string;
  rowCount: number;
  columnCount: number;
  /** Sparse: a missing row or cell is blank. */
  rows: (SheetCell | undefined)[][];
  merges: CellRange[];
  columnWidths: (number | undefined)[];
}

function readSheet(name: string, sheet: WorkSheet): SheetData {
  const range = utils.decode_range(sheet["!ref"] ?? "A1");
  const rows: SheetData["rows"] = [];
  // Measured from the cells: `!ref` can claim a million rows for one that only
  // had its formatting changed.
  let rowCount = 0;
  let columnCount = 0;

  (sheet["!data"] ?? []).forEach((source, r) => {
    if (!source) return;
    const row: SheetData["rows"][number] = [];
    source.forEach((cell, c) => {
      if (!cell) return;
      const text = cell.w ?? (cell.v === undefined ? "" : String(cell.v));
      if (text === "" && !cell.f) return;
      row[c] = { text, numeric: cell.t === "n", formula: cell.f };
      rowCount = Math.max(rowCount, r + 1);
      columnCount = Math.max(columnCount, c + 1);
    });
    if (row.length > 0) rows[r] = row;
  });

  const merges = (sheet["!merges"] ?? [])
    .filter(({ s }) => s.r < rowCount && s.c < columnCount)
    .map(({ s, e }) => ({
      top: s.r,
      left: s.c,
      bottom: Math.min(e.r, rowCount - 1),
      right: Math.min(e.c, range.e.c, columnCount - 1),
    }));

  return {
    name,
    rowCount,
    columnCount,
    rows,
    merges,
    columnWidths: Array.from(
      { length: columnCount },
      (_, c) => sheet["!cols"]?.[c]?.wpx,
    ),
  };
}

/**
 * Reads XLSX, XLS and ODS. Hidden sheets are left out, as Excel does. Throws
 * for a password-protected or damaged workbook.
 */
export function readWorkbook(bytes: ArrayBuffer): SheetData[] {
  const workbook = read(bytes, {
    type: "array",
    dense: true,
    cellStyles: true,
    cellHTML: false,
  });
  return workbook.SheetNames.filter(
    (_, index) => !workbook.Workbook?.Sheets?.[index]?.Hidden,
  ).map((name) => readSheet(name, workbook.Sheets[name]));
}
