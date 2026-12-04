/**
 * Table structure in the save: retagging the cells of a table the file tags,
 * and writing a table the session tagged as Table, TR and TH/TD elements.
 */
import type { AddedTable } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type {
  CellTag,
  CellPlace,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import {
  indirectRef,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  readTable,
  tableHolding,
} from "@editor/tools/pdfTextEditor/pdfdoc/readTables";
import { unusedObjectNumber } from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import {
  tableAttributeEntry,
  withTableAttributes,
} from "@editor/tools/pdfTextEditor/pdfdoc/tableAttributes";

/** A cell of a table the file tags, by its place in the grid, and its new tag. */
export type CellTagEdit = Pick<CellPlace, "row" | "col"> & CellTag;

/**
 * Write `cells` into the table holding element `owner`, as /S and a /Scope a
 * header keeps and a data cell drops. The grid is read as `bodies` leaves
 * the tree, and the cells written there. Returns why it could not be, or
 * null; nothing is written then.
 */
export function retagTableCells(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  owner: number,
  cells: readonly CellTagEdit[],
): string | null {
  const body = (num: number) => bodies.get(num) ?? pdf.objectBody(num);
  const tableNum = tableHolding(nodes, owner);
  const grid = tableNum === null ? null : readTable(pdf, body, nodes, tableNum);
  if (!grid) return "its content is in no table";
  const written = new Map<number, string>();
  for (const change of cells) {
    const cell = grid.cells.find(
      ({ row, col }) => row === change.row && col === change.col,
    );
    const element = cell ? body(cell.num) : null;
    if (!cell || !element) return "the table has no such cell";
    const typed = setDictEntry(element, "S", `/${change.type}`);
    const scope = change.type === "TH" ? change.scope : null;
    const updated = typed && withTableAttributes(pdf, body, typed, { scope });
    if (!updated) return "a table cell is not a dictionary";
    written.set(cell.num, updated);
  }
  for (const [num, updated] of written) bodies.set(num, updated);
  return null;
}

/**
 * Write `table` as element `num`, a Table whose parent is `parent`, on page
 * `pageNum`: a TR per row a cell starts in, and each cell holding its MCID,
 * which `slots` (the page's ParentTree array) is pointed at.
 */
export function writeTable(
  pdf: RawPdf,
  bodies: Map<number, string>,
  num: number,
  parent: number,
  pageNum: number,
  table: AddedTable,
  slots: string[],
): void {
  const page = indirectRef(pdf, pageNum);
  // Claimed before numbering its parts, which unusedObjectNumber skips.
  bodies.set(num, "<< >>");
  const rows: number[] = [];
  for (let row = 0; row < table.rows; row++) {
    const rowNum = unusedObjectNumber(pdf, bodies);
    bodies.set(rowNum, "<< >>");
    rows.push(rowNum);
    const cells = table.cells.filter((cell) => cell.row === row);
    const cellNums = cells.map((cell) => {
      const cellNum = unusedObjectNumber(pdf, bodies);
      const content = cell.mcid === null ? "" : ` /K ${cell.mcid}`;
      const attributes = tableAttributeEntry({
        scope: cell.type === "TH" ? cell.scope : null,
        rowSpan: cell.rowSpan,
        colSpan: cell.colSpan,
      });
      bodies.set(
        cellNum,
        `<< /Type /StructElem /S /${cell.type} /P ${rowNum} 0 R /Pg ${page}${content}${attributes} >>`,
      );
      if (cell.mcid !== null) {
        while (slots.length < cell.mcid) slots.push("null");
        slots[cell.mcid] = `${cellNum} 0 R`;
      }
      return `${cellNum} 0 R`;
    });
    bodies.set(
      rowNum,
      `<< /Type /StructElem /S /TR /P ${num} 0 R /Pg ${page} /K [${cellNums.join(" ")}] >>`,
    );
  }
  bodies.set(
    num,
    `<< /Type /StructElem /S /Table /P ${indirectRef(pdf, parent)} /Pg ${page} ` +
      `/K [${rows.map((row) => `${row} 0 R`).join(" ")}] >>`,
  );
}
