/**
 * Move captions into what they caption: a Caption is the first or last kid
 * of the Figure or Table it belongs to, so it is read just before or just
 * after it.
 */
import type { CaptionHolder } from "@editor/tools/pdfTextEditor/model/PageStructure";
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
import { tableHolding } from "@editor/tools/pdfTextEditor/pdfdoc/readTables";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

/**
 * What a caption is moved into, by content it owns as the save finds it: a
 * Figure's own content, or a cell's of a Table.
 */
export interface CaptionTarget extends CaptionHolder {
  of: "Figure" | "Table";
}

export interface CaptionMove {
  pageIndex: number;
  /** Content the caption's block owns. */
  mcid: number;
  target: CaptionTarget;
}

/**
 * Make each caption's block a kid of its target, first or last, taking it
 * from among its parent's kids. Reads elements through `parentTree`, so it
 * finds those the save added. Bodies are written to `bodies`. Returns why a
 * move could not be made, by index; the caller must then discard everything.
 */
export function moveCaptions(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  moves: readonly CaptionMove[],
): Map<number, string> {
  const failed = new Map<number, string>();
  for (const [index, move] of moves.entries()) {
    const reason = moveCaption(pdf, nodes, bodies, parentTree, move);
    if (reason) failed.set(index, reason);
  }
  return failed;
}

function moveCaption(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  { pageIndex, mcid, target }: CaptionMove,
): string | null {
  const body = (num: number) => bodies.get(num) ?? pdf.objectBody(num);
  const owner = ownerOf(pdf, parentTree, pageIndex, mcid);
  if (owner === null) return "no structure element owns the caption's text";
  const held = ownerOf(pdf, parentTree, target.pageIndex, target.mcid);
  const holder = held === null ? null : holderOf(nodes, held, target.of);
  if (held === null || holder === null) {
    return `what it captions is in no ${target.of}`;
  }
  const caption = nodes.blockOf(owner);
  const captionBody = body(caption);
  const parent = captionBody ? pdf.dictRef(captionBody, "P") : null;
  if (!captionBody || parent === null) {
    return "the caption's parent cannot be read";
  }
  if (
    ancestors(nodes, held).includes(caption) ||
    (parent !== holder && ancestors(nodes, parent).includes(holder))
  ) {
    return "the caption is part of what it captions";
  }
  const parentBody = body(parent);
  const parentKids = parentBody ? elementKids(pdf, parentBody) : null;
  const at =
    parentKids?.findIndex((kid) => referencedObject(kid) === caption) ?? -1;
  if (!parentBody || !parentKids || at < 0) {
    return "the caption's parent cannot be read";
  }
  parentKids.splice(at, 1);
  const leftParent = setDictEntry(parentBody, "K", `[${parentKids.join(" ")}]`);
  // Read after the caption leaves, in case it was already the holder's kid.
  const holderBody = parent === holder ? leftParent : body(holder);
  const holderKids = holderBody ? elementKids(pdf, holderBody) : null;
  if (!leftParent || !holderBody || !holderKids) {
    return `the ${target.of} cannot be read`;
  }
  const ref = indirectRef(pdf, caption);
  if (target.first) holderKids.unshift(ref);
  else holderKids.push(ref);
  const joined = setDictEntry(holderBody, "K", `[${holderKids.join(" ")}]`);
  const moved = setDictEntry(captionBody, "P", indirectRef(pdf, holder));
  if (!joined || !moved) return `the ${target.of} cannot be read`;
  bodies.set(parent, leftParent);
  bodies.set(holder, joined);
  bodies.set(caption, moved);
  nodes.forget([caption]);
  return null;
}

function ownerOf(
  pdf: RawPdf,
  parentTree: ParentTreeWriter,
  pageIndex: number,
  mcid: number,
): number | null {
  const pageNum = pdf.pageNumberAt(pageIndex);
  const slots = pageNum === null ? null : parentTree.slots(pageNum);
  return referencedObject(slots?.[mcid] ?? "");
}

// A Figure is found as the block, not by its /S: a retag to Figure in the same
// save is already written, but `nodes` may have read the element before it.
function holderOf(
  nodes: StructureNodes,
  held: number,
  of: CaptionTarget["of"],
): number | null {
  return of === "Table" ? tableHolding(nodes, held) : nodes.blockOf(held);
}

/** Element `num` and the elements above it, nearest first. */
function ancestors(nodes: StructureNodes, num: number): number[] {
  const out: number[] = [];
  for (let at: number | null = num; at !== null && !out.includes(at);) {
    out.push(at);
    at = nodes.node(at)?.parent ?? null;
  }
  return out;
}
