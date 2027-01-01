/**
 * Give content the file leaves untagged an element of its own. The editor
 * marked the content with its MCID before PDFium regenerated the page, so
 * only the tree changes here.
 */
import {
  elementKids,
  pageSites,
  type ParentTreeWriter,
  type PageSites,
} from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  indirectRef,
  referencedObject,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import { unusedObjectNumber } from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import { encodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";
import type { AddedTable } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { writeTable } from "@editor/tools/pdfTextEditor/pdfdoc/passes/tableElements";

export interface NewElement {
  pageIndex: number;
  mcid: number;
  type: StructureType;
  alt: string | null;
  /** Its /Lang; null to read it in its parent's language. */
  lang: string | null;
  /**
   * The MCID of the content the element reads after: it goes after the
   * block holding that, or where `placement` puts the page's first content
   * when null or unowned.
   */
  after: number | null;
  /**
   * True when text was cut out of it, which cutElements writes once it is in
   * the tree. The cut may have taken all of it, so its MCID need not be on
   * the page.
   */
  cutFrom?: boolean;
  /**
   * Set for a Table: its rows and cells are written under it, each cell
   * holding its own MCID, of which `mcid` is one.
   */
  table?: AddedTable;
}

/** Where a new element joins `parent`'s kids: beside `sibling`, or last when that is null or not among them. */
export interface Placement {
  parent: number;
  sibling: number | null;
  before: boolean;
}

/**
 * Plan an element for each of `elements`, in order, so one placed after an
 * earlier one finds it. New element bodies, and the parents they join, are
 * written to `bodies`, and ParentTree slots to `parentTree`. Returns why a
 * figure could not be added, by index; nothing is written for a document
 * with any failure, so the caller must discard it all.
 */
export async function addElements(
  pdf: RawPdf,
  treeRoot: number,
  nodes: StructureNodes,
  elements: readonly NewElement[],
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
): Promise<Map<number, string>> {
  const failed = new Map<number, string>();
  const body = (num: number) => bodies.get(num) ?? pdf.objectBody(num);
  const sites = new Map<number, Promise<PageSites | null>>();

  for (const [index, element] of elements.entries()) {
    const pageNum = pdf.pageNumberAt(element.pageIndex);
    const slots = pageNum === null ? null : parentTree.slots(pageNum);
    if (pageNum === null || !slots) {
      failed.set(index, "its page has no ParentTree array");
      continue;
    }
    const mcids = element.table
      ? element.table.cells.flatMap(({ mcid }) => (mcid === null ? [] : [mcid]))
      : [element.mcid];
    if (mcids.some((mcid) => referencedObject(slots[mcid] ?? "") !== null)) {
      failed.set(index, "another element owns its MCID");
      continue;
    }
    if (!sites.has(pageNum)) sites.set(pageNum, pageSites(pdf, pageNum));
    const read = await sites.get(pageNum)!;
    const carried = (mcid: number) =>
      read?.sites.some((site) => site.mcid === mcid) ?? false;
    if (!element.cutFrom && !mcids.every(carried)) {
      failed.set(index, "the page's content does not carry its MCID");
      continue;
    }

    const place = placement(
      pdf,
      body,
      treeRoot,
      nodes,
      pageNum,
      (num) => parentTree.slots(num),
      element.after,
    );
    const parent = body(place.parent);
    const num = unusedObjectNumber(pdf, bodies);
    if (num === null) {
      failed.set(index, "no object numbers left");
      continue;
    }
    const joined = parent ? withKid(pdf, parent, place, num) : null;
    if (!joined) {
      failed.set(index, "its parent element cannot be read");
      continue;
    }
    bodies.set(place.parent, joined);
    if (element.table) {
      const reason = writeTable(
        pdf,
        bodies,
        num,
        place.parent,
        pageNum,
        element.table,
        slots,
      );
      if (reason) failed.set(index, reason);
      continue;
    }
    const id = element.type === "Note" ? ` /ID ${noteId(num)}` : "";
    bodies.set(
      num,
      `<< /Type /StructElem /S /${element.type} /P ${indirectRef(pdf, place.parent)} ` +
        `/Pg ${indirectRef(pdf, pageNum)} /K ${element.mcid}` +
        `${textEntry("Alt", element.alt)}${textEntry("Lang", element.lang)}${id} >>`,
    );
    while (slots.length < element.mcid) slots.push("null");
    slots[element.mcid] = `${num} 0 R`;
  }
  return failed;
}

/** ` /Key (value)` for a new element's dictionary; empty for null. */
export function textEntry(key: string, value: string | null): string {
  return value === null ? "" : ` /${key} ${encodeTextString(value)}`;
}

/** A page's ParentTree slots by the page's object number; null when it has no array. */
export type PageSlotsOf = (pageNum: number) => readonly string[] | null;

type Beside = (owner: number | null, before: boolean) => Placement | null;

/**
 * After the block holding MCID `after`; else before the block holding the
 * page's first tagged content; else, for a page with none, after the last
 * block of the closest page before it that has some, or before the first
 * block of the closest page after it; else last in the document's top
 * element.
 */
export function placement(
  pdf: RawPdf,
  body: (num: number) => string | null,
  treeRoot: number,
  nodes: StructureNodes,
  pageNum: number,
  slotsOf: PageSlotsOf,
  after: number | null,
): Placement {
  // Text read after a paragraph that ends in a link is not part of the link,
  // nor of the paragraph.
  const beside: Beside = (owner, before) => {
    const sibling = owner === null ? null : nodes.placementSibling(owner);
    const parent =
      sibling === null ? null : pdf.dictRef(body(sibling) ?? "", "P");
    return parent === null ? null : { parent, sibling, before };
  };
  const slots = slotsOf(pageNum) ?? [];
  const anchor = after === null ? null : referencedObject(slots[after] ?? "");
  const first = slots
    .map((slot) => referencedObject(slot))
    .find((num) => num !== null);
  const found =
    beside(anchor, false) ??
    beside(first ?? null, true) ??
    besideNearestPage(pdf, body, treeRoot, nodes, pageNum, slotsOf, beside);
  if (found) return found;
  const top = elementKids(pdf, body(treeRoot) ?? "");
  const only = top?.length === 1 ? referencedObject(top[0]) : null;
  return { parent: only ?? treeRoot, sibling: null, before: false };
}

// A save adds pages' elements in the order the editor read the pages, so a
// page placed last in the document would read wherever that order put it.
function besideNearestPage(
  pdf: RawPdf,
  body: (num: number) => string | null,
  treeRoot: number,
  nodes: StructureNodes,
  pageNum: number,
  slotsOf: PageSlotsOf,
  beside: Beside,
): Placement | null {
  const pages = pdf.pageNumbers();
  const at = pages.indexOf(pageNum);
  if (at < 0) return null;
  const blocksOn = (num: number): Set<number> =>
    new Set(
      (slotsOf(num) ?? []).flatMap((slot) => {
        const owner = referencedObject(slot);
        return owner === null ? [] : [nodes.placementSibling(owner)];
      }),
    );
  for (let i = at - 1; i >= 0; i--) {
    const last = endmostInTree(pdf, body, treeRoot, blocksOn(pages[i]), "last");
    if (last !== null) return beside(last, false);
  }
  for (let i = at + 1; i < pages.length; i++) {
    const first = endmostInTree(
      pdf,
      body,
      treeRoot,
      blocksOn(pages[i]),
      "first",
    );
    if (first !== null) return beside(first, true);
  }
  return null;
}

/**
 * The first or last of `targets` in the depth-first /K order a reader
 * follows; null when the tree reaches none. Walks in from that end and stops
 * at the first found: a bulk save places each page beside the one just placed,
 * near the end, so a walk of the whole tree per page would be quadratic.
 */
function endmostInTree(
  pdf: RawPdf,
  body: (num: number) => string | null,
  treeRoot: number,
  targets: ReadonlySet<number>,
  end: "first" | "last",
): number | null {
  if (targets.size === 0) return null;
  const seen = new Set<number>();
  const visit = (num: number): number | null => {
    if (seen.has(num)) return null;
    seen.add(num);
    if (end === "first" && targets.has(num)) return num;
    const kids = (elementKids(pdf, body(num) ?? "") ?? []).flatMap((kid) => {
      const ref = referencedObject(kid);
      return ref === null ? [] : [ref];
    });
    if (end === "last") kids.reverse();
    for (const kid of kids) {
      const found = visit(kid);
      if (found !== null) return found;
    }
    return end === "last" && targets.has(num) ? num : null;
  };
  return visit(treeRoot);
}

/** The parent's body with `num` among its /K as `place` puts it; at the end when the sibling is not there. */
export function withKid(
  pdf: RawPdf,
  parent: string,
  place: Placement,
  num: number,
): string | null {
  const kids = elementKids(pdf, parent);
  if (!kids) return null;
  const at = kids.findIndex((kid) => referencedObject(kid) === place.sibling);
  kids.splice(insertionIndex(kids.length, at, place.before), 0, `${num} 0 R`);
  return setDictEntry(parent, "K", `[${kids.join(" ")}]`);
}

function insertionIndex(count: number, at: number, before: boolean): number {
  if (at < 0) return count;
  return before ? at : at + 1;
}

/**
 * The /ID PDF/UA-1 7.9 requires on a Note, unique in the file as the
 * object number is.
 */
export function noteId(num: number): string {
  return `(note-${num})`;
}
