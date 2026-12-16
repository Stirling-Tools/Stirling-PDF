import {
  isTableCellType,
  placeCells,
  type TableCellTags,
  type TableGrid,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  referencedObject,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import { readTableAttributes } from "@editor/tools/pdfTextEditor/pdfdoc/tableAttributes";

/** A cell of a table the file tags, by its element's object number. */
export interface RawTableCell extends TableCellTags {
  num: number;
}

type Body = (num: number) => string | null;

const ROW_GROUPS: ReadonlySet<string> = new Set(["THead", "TBody", "TFoot"]);

/**
 * The grid of the Table element `tableNum`: its rows, directly or in row
 * groups, and their header and data cells, laid out by their spans. Anything
 * else among its kids, such as a Caption, is not part of the grid. Null when
 * the element is not a table.
 */
export function readTable(
  pdf: RawPdf,
  body: Body,
  nodes: StructureNodes,
  tableNum: number,
): TableGrid<RawTableCell> | null {
  if (nodes.node(tableNum)?.type !== "Table") return null;
  const rows: Omit<RawTableCell, "row" | "col">[][] = [];
  for (const num of kidElements(pdf, body, tableNum)) {
    const type = nodes.node(num)?.type;
    if (type === "TR") rows.push(cellsOf(pdf, body, nodes, num));
    if (!type || !ROW_GROUPS.has(type)) continue;
    for (const row of kidElements(pdf, body, num)) {
      if (nodes.node(row)?.type === "TR") {
        rows.push(cellsOf(pdf, body, nodes, row));
      }
    }
  }
  return placeCells(rows);
}

/** The nearest Table holding element `num`, itself included; null when none does. */
export function tableHolding(
  nodes: StructureNodes,
  num: number,
): number | null {
  const seen = new Set<number>();
  for (let at: number | null = num; at !== null && !seen.has(at);) {
    seen.add(at);
    const node = nodes.node(at);
    if (!node) return null;
    if (node.type === "Table") return at;
    at = node.parent;
  }
  return null;
}

function cellsOf(
  pdf: RawPdf,
  body: Body,
  nodes: StructureNodes,
  rowNum: number,
): Omit<RawTableCell, "row" | "col">[] {
  return kidElements(pdf, body, rowNum).flatMap((num) => {
    const type = nodes.node(num)?.type ?? null;
    const element = body(num);
    if (!isTableCellType(type) || !element) return [];
    const { scope, rowSpan, colSpan } = readTableAttributes(pdf, body, element);
    return [
      { num, type, scope: type === "TH" ? scope : null, rowSpan, colSpan },
    ];
  });
}

/** The object numbers of the element's kids that are elements, in /K order. */
export function kidElements(pdf: RawPdf, body: Body, num: number): number[] {
  return (elementKids(pdf, body(num) ?? "") ?? []).flatMap((kid) => {
    const ref = referencedObject(kid);
    return ref === null ? [] : [ref];
  });
}
