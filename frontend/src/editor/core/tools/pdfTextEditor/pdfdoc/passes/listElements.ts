/**
 * Make blocks the items of a new list (ISO 32000-1 14.8.4.3.3): each block
 * becomes an LBody in an LI of its own, any Lbl among its kids moved out to
 * be read before it, and a deeper item starts a list nested in the LBody of
 * the item before it.
 */
import type { ListNumbering } from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  currentBody,
  memberBlocks,
  takeBlocks,
  type ContentAt,
} from "@editor/tools/pdfTextEditor/pdfdoc/passes/groupElements";
import {
  elementKids,
  type ParentTreeWriter,
} from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  indirectRef,
  referencedObject,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  isAllocatableObjectNumber,
  unusedObjectNumber,
} from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

export interface ListItemAt extends ContentAt {
  /** 0 for an item of the list itself; at most one more than the item before it. */
  level: number;
  /** How its label numbers it; null for none. The first item of each list decides that list's. */
  numbering: ListNumbering | null;
}

export interface BlockList {
  /** In the order the list reads them. */
  items: readonly ListItemAt[];
}

/** A list the pass writes, by its object number. */
interface ListPlan {
  parent: number;
  numbering: ListNumbering | null;
  items: string[];
}

/** The LI an element the pass moves goes in. */
interface Placement {
  item: number;
  /** The nearest element above it the pass does not add, for keepingLanguage. */
  langParent: number;
}

/** An item's block, which becomes its LBody, with the kids it keeps. */
interface BodyPlan extends Placement {
  kids: string[];
}

/**
 * Write each list where its first item's block stood, as groupElements
 * places a group. Bodies are written to `bodies`. Returns why a list could
 * not be written, by index; the caller must then discard everything.
 */
export function listElements(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  lists: readonly BlockList[],
): Map<number, string> {
  const failed = new Map<number, string>();
  for (const [index, list] of lists.entries()) {
    const reason = writeList(pdf, nodes, bodies, parentTree, list);
    if (reason) failed.set(index, reason);
  }
  return failed;
}

function writeList(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  list: BlockList,
): string | null {
  const owners = memberBlocks(nodes, parentTree, list.items);
  if (typeof owners === "string") return owners;
  if (new Set(owners).size !== owners.length) {
    return "two list items are one element";
  }
  const top = unusedObjectNumber(pdf, bodies);
  if (top === null) return "no object numbers left";
  const taken = takeBlocks(pdf, bodies, owners, `${top} 0 R`);
  if (typeof taken === "string") return taken;
  const { parent, updates } = taken;
  const body = (num: number) => currentBody(pdf, bodies, updates, num);
  const isLabel = (kid: string) => {
    const num = referencedObject(kid);
    return num !== null && nodes.node(num)?.type === "Lbl";
  };

  let next = top + 1;
  const allocate = (): number | null =>
    isAllocatableObjectNumber(next) ? next++ : null;
  const lists = new Map<number, ListPlan>();
  const items = new Map<number, { list: number; kids: string[] }>();
  const blocks = new Map<number, BodyPlan>();
  const labels = new Map<number, Placement>();
  const open: { list: number; langParent: number; last: number | null }[] = [];
  for (const [index, { level, numbering }] of list.items.entries()) {
    const block = owners[index];
    open.length = Math.min(open.length, level + 1);
    if (open.length < level + 1) {
      const holder = open.length === 0 ? parent : open.at(-1)!.last;
      if (open.length !== level || holder === null) {
        return "a list item is nested deeper than the item before it";
      }
      const nested = open.length === 0 ? top : allocate();
      if (nested === null) return "no object numbers left";
      lists.set(nested, { parent: holder, numbering, items: [] });
      if (open.length > 0) blocks.get(holder)!.kids.push(`${nested} 0 R`);
      open.push({ list: nested, langParent: holder, last: null });
    }
    const current = open.at(-1)!;
    const kids = elementKids(pdf, body(block));
    if (!kids) return "a list item's kids cannot be read";
    const item = allocate();
    if (item === null) return "no object numbers left";
    const hoisted = kids.filter(isLabel);
    lists.get(current.list)!.items.push(`${item} 0 R`);
    items.set(item, {
      list: current.list,
      kids: [...hoisted, indirectRef(pdf, block)],
    });
    const placement = { item, langParent: current.langParent };
    blocks.set(block, {
      ...placement,
      kids: kids.filter((kid) => !isLabel(kid)),
    });
    for (const label of hoisted) {
      labels.set(referencedObject(label)!, placement);
    }
    current.last = block;
  }

  for (const [num, { item, langParent, kids }] of blocks) {
    const moved = reparented(nodes, num, body(num), item, langParent);
    const written = moved && setDictEntry(moved, "K", `[${kids.join(" ")}]`);
    const lbody = written && setDictEntry(written, "S", "/LBody");
    if (!lbody) return "a list item is not a dictionary";
    updates.set(num, lbody);
  }
  for (const [num, { item, langParent }] of labels) {
    const moved = reparented(nodes, num, body(num), item, langParent);
    if (!moved) return "a list item's label is not a dictionary";
    updates.set(num, moved);
  }
  for (const [num, { parent: holder, numbering, items: kids }] of lists) {
    const attributes = numbering
      ? ` /A << /O /List /ListNumbering /${numbering} >>`
      : "";
    bodies.set(
      num,
      `<< /Type /StructElem /S /L /P ${indirectRef(pdf, holder)}${attributes} /K [${kids.join(" ")}] >>`,
    );
  }
  for (const [num, { list: holder, kids }] of items) {
    bodies.set(
      num,
      `<< /Type /StructElem /S /LI /P ${holder} 0 R /K [${kids.join(" ")}] >>`,
    );
  }
  for (const [num, value] of updates) bodies.set(num, value);
  nodes.forget([...blocks.keys(), ...labels.keys()]);
  return null;
}

/**
 * `body` with element `num` given parent `item`, keeping the language it is
 * read in: the lists and items the pass adds carry no /Lang, so it would
 * otherwise read in `langParent`'s.
 */
function reparented(
  nodes: StructureNodes,
  num: number,
  body: string,
  item: number,
  langParent: number,
): string | null {
  const moved = setDictEntry(body, "P", `${item} 0 R`);
  return moved && nodes.keepingLanguage(num, moved, langParent);
}
