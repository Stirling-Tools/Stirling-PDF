/**
 * Table structure in the save: retagging the cells of a table the file tags,
 * replacing one with paragraphs, and writing a table the session tagged as
 * Table, TR and TH/TD elements.
 */
import type { AddedTable } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type {
  CellTag,
  CellPlace,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import { isInlineType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { isTableCellType } from "@editor/tools/pdfTextEditor/model/tableTags";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  indirectRef,
  referencedObject,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  kidElements,
  readTable,
  tableHolding,
} from "@editor/tools/pdfTextEditor/pdfdoc/readTables";
import { unusedObjectNumber } from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import {
  tableAttributeEntry,
  withoutTableAttributes,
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
 * which `slots` (the page's ParentTree array) is pointed at. A row no cell
 * starts in, all of it covered by spans from above, gets no TR, and those
 * spans count only the rows that do: /RowSpan counts TRs.
 */
export function writeTable(
  pdf: RawPdf,
  bodies: Map<number, string>,
  num: number,
  parent: number,
  pageNum: number,
  table: AddedTable,
  slots: string[],
): string | null {
  const page = indirectRef(pdf, pageNum);
  // Claimed before numbering its parts, which unusedObjectNumber skips.
  bodies.set(num, "<< >>");
  const rows: number[] = [];
  const started = new Set(table.cells.map((cell) => cell.row));
  const rowsIn = (from: number, span: number) =>
    Array.from({ length: span }, (_, i) => from + i).filter((row) =>
      started.has(row),
    ).length;
  for (const row of [...started].sort((a, b) => a - b)) {
    const rowNum = unusedObjectNumber(pdf, bodies);
    if (rowNum === null) return "no object numbers left";
    bodies.set(rowNum, "<< >>");
    rows.push(rowNum);
    const cells = table.cells.filter((cell) => cell.row === row);
    const cellNums: string[] = [];
    for (const cell of cells) {
      const cellNum = unusedObjectNumber(pdf, bodies);
      if (cellNum === null) return "no object numbers left";
      const content = cell.mcid === null ? "" : ` /K ${cell.mcid}`;
      const attributes = tableAttributeEntry({
        scope: cell.type === "TH" ? cell.scope : null,
        rowSpan: rowsIn(cell.row, cell.rowSpan),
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
      cellNums.push(`${cellNum} 0 R`);
    }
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
  return null;
}

const ROW_PARTS: ReadonlySet<string> = new Set([
  "TR",
  "THead",
  "TBody",
  "TFoot",
]);

/**
 * Replace the table holding element `owner` with its content, in its place
 * among its parent's kids: a cell holding content or inline elements becomes
 * a P, which keeps its MCIDs so the ParentTree still finds it, and keeps its
 * key as the block of its text; a cell holding only blocks gives them to the
 * parent; an empty cell is dropped; anything else the table holds, such as a
 * Caption, moves up as it is. Each element moved keeps the language it was
 * read in: the nearest /Lang among it and the table parts above it. The
 * rows and the table are left unreferenced, and `nodes` reads the moved
 * elements again. Returns why it could not be, or null; nothing is written
 * then.
 */
export function replaceTableWithParagraphs(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  owner: number,
): string | null {
  const body = (num: number) => bodies.get(num) ?? pdf.objectBody(num);
  const tableNum = tableHolding(nodes, owner);
  const tableBody = tableNum === null ? null : body(tableNum);
  if (tableNum === null || !tableBody) return "its content is in no table";
  const parentNum = pdf.dictRef(tableBody, "P");
  const parentBody = parentNum === null ? null : body(parentNum);
  const parentKids = parentBody ? elementKids(pdf, parentBody) : null;
  const at =
    parentKids?.findIndex((kid) => referencedObject(kid) === tableNum) ?? -1;
  if (parentNum === null || !parentBody || !parentKids || at < 0) {
    return "the table's parent cannot be read";
  }
  const parentRef = indirectRef(pdf, parentNum);
  const written = new Map<number, string>();
  const moved: number[] = [];
  const moveUp = (
    num: number,
    as: string | null,
    lang: string | null = null,
  ): boolean => {
    const element = body(num);
    let updated = element && setDictEntry(element, "P", parentRef);
    if (updated && as) {
      updated = setDictEntry(updated, "S", `/${as}`);
      updated = updated && withoutTableAttributes(pdf, body, updated);
    }
    if (updated && lang && !pdf.valueSpan(updated, "Lang")) {
      updated = setDictEntry(updated, "Lang", lang);
    }
    if (!updated) return false;
    written.set(num, updated);
    moved.push(num);
    return true;
  };
  const ownLang = (num: number) =>
    pdf.valueSpan(body(num) ?? "", "Lang")?.text ?? null;
  const visit = (num: number, inherited: string | null): boolean => {
    const type = nodes.node(num)?.type ?? null;
    if (type !== null && ROW_PARTS.has(type)) {
      const lang = ownLang(num) ?? inherited;
      return kidElements(pdf, body, num).every((kid) => visit(kid, lang));
    }
    if (!isTableCellType(type)) return moveUp(num, null, inherited);
    const cell = body(num) ?? "";
    const kids = elementKids(pdf, cell) ?? [];
    const children = kidElements(pdf, body, num).filter(
      (kid) => nodes.node(kid) !== null,
    );
    const inline = children.some((child) => {
      const type = nodes.node(child)?.type;
      return type != null && isInlineType(type);
    });
    if (kids.length > children.length || inline) {
      return moveUp(num, "P", inherited);
    }
    const lang = ownLang(num) ?? inherited;
    return children.every((child) => moveUp(child, null, lang));
  };
  const tableLang = ownLang(tableNum);
  if (!kidElements(pdf, body, tableNum).every((kid) => visit(kid, tableLang))) {
    return "a table element is not a dictionary";
  }
  parentKids.splice(at, 1, ...moved.map((num) => indirectRef(pdf, num)));
  const parent = setDictEntry(parentBody, "K", `[${parentKids.join(" ")}]`);
  if (!parent) return "the table's parent cannot be read";
  for (const [num, updated] of written) bodies.set(num, updated);
  bodies.set(parentNum, parent);
  nodes.forget(moved);
  return null;
}
