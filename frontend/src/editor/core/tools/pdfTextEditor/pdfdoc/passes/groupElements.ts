/**
 * Wrap blocks in a new grouping element, such as a TOC, each block first in an
 * item element of its own, such as a TOCI.
 */
import type { StructureType } from "@editor/tools/pdfTextEditor/model/structureTypes";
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
import { unusedObjectNumber } from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

export interface BlockGroup {
  type: StructureType;
  /** The type each block is wrapped in first; null to hold the blocks themselves. */
  item: StructureType | null;
  /** Content each block owns, in the order the group reads them. */
  members: readonly { pageIndex: number; mcid: number }[];
}

/**
 * Write each group where the earliest of its members stood among the first
 * member's parent's kids, taking every member from wherever it is: anything
 * that stood between them there is read after the group. Reads elements
 * through `parentTree`, so it finds those the save added. Bodies are written
 * to `bodies`. Returns why a group could not be written, by index; the caller
 * must then discard everything.
 */
export function groupElements(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  groups: readonly BlockGroup[],
): Map<number, string> {
  const failed = new Map<number, string>();
  for (const [index, group] of groups.entries()) {
    const reason = writeGroup(pdf, nodes, bodies, parentTree, group);
    if (reason) failed.set(index, reason);
  }
  return failed;
}

function writeGroup(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  group: BlockGroup,
): string | null {
  const blocks: number[] = [];
  for (const { pageIndex, mcid } of group.members) {
    const owner = parentTree.owner(pageIndex, mcid);
    if (owner === null) return "no structure element owns a member's text";
    const block = nodes.blockOf(owner);
    if (!blocks.includes(block)) blocks.push(block);
  }
  const updates = new Map<number, string>();
  const body = (num: number) =>
    updates.get(num) ?? bodies.get(num) ?? pdf.objectBody(num) ?? "";
  const parentOf = (num: number) => pdf.dictRef(body(num), "P");
  const members = new Set(blocks);
  const isMember = (kid: string) => {
    const ref = referencedObject(kid);
    return ref !== null && members.has(ref);
  };

  const parent = blocks.length > 0 ? parentOf(blocks[0]) : null;
  const parentKids = parent === null ? null : elementKids(pdf, body(parent));
  const at = parentKids?.findIndex(isMember) ?? -1;
  if (parent === null || !parentKids || at < 0) {
    return "a member's parent cannot be read";
  }
  for (const block of blocks) {
    const from = parentOf(block);
    if (from === null) return "a member's parent cannot be read";
    if (from === parent) continue;
    const kids = elementKids(pdf, body(from));
    const left = kids && setDictEntry(body(from), "K", kidList(kids, isMember));
    if (!left) return "a member's parent cannot be read";
    updates.set(from, left);
  }

  const groupNum = unusedObjectNumber(pdf, bodies);
  const items = blocks.map((block, index) => {
    if (!group.item) return { block, holder: groupNum };
    return { block, holder: groupNum + 1 + index };
  });
  const kept = parentKids.filter((kid) => !isMember(kid));
  kept.splice(at, 0, `${groupNum} 0 R`);
  const placed = setDictEntry(body(parent), "K", `[${kept.join(" ")}]`);
  if (!placed) return "a member's parent cannot be read";
  updates.set(parent, placed);
  for (const { block, holder } of items) {
    const reparented = setDictEntry(body(block), "P", `${holder} 0 R`);
    // The group and its items carry no /Lang: the parent decides.
    const moved =
      reparented && nodes.keepingLanguage(block, reparented, parent);
    if (!moved) return "a member is not a dictionary";
    updates.set(block, moved);
  }

  const kids = group.item
    ? items.map(({ holder }) => `${holder} 0 R`)
    : blocks.map((block) => indirectRef(pdf, block));
  bodies.set(
    groupNum,
    `<< /Type /StructElem /S /${group.type} /P ${indirectRef(pdf, parent)} /K [${kids.join(" ")}] >>`,
  );
  if (group.item) {
    for (const { block, holder } of items) {
      bodies.set(
        holder,
        `<< /Type /StructElem /S /${group.item} /P ${groupNum} 0 R /K [${indirectRef(pdf, block)}] >>`,
      );
    }
  }
  for (const [num, value] of updates) bodies.set(num, value);
  nodes.forget(blocks);
  return null;
}

function kidList(kids: readonly string[], drop: (kid: string) => boolean) {
  return `[${kids.filter((kid) => !drop(kid)).join(" ")}]`;
}
