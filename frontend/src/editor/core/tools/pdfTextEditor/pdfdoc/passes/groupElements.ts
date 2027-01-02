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
import {
  isAllocatableObjectNumber,
  unusedObjectNumber,
} from "@editor/tools/pdfTextEditor/pdfdoc/revision";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

/** Content a block owns on a page. */
export interface ContentAt {
  pageIndex: number;
  mcid: number;
}

export interface BlockGroup {
  type: StructureType;
  /** The type each block is wrapped in first; null to hold the blocks themselves. */
  item: StructureType | null;
  /** Content each block owns, in the order the group reads them. */
  members: readonly ContentAt[];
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
  const owners = memberBlocks(nodes, parentTree, group.members);
  if (typeof owners === "string") return owners;
  const blocks = [...new Set(owners)];
  const groupNum = unusedObjectNumber(pdf, bodies);
  if (groupNum === null) return "no object numbers left";
  if (group.item && !isAllocatableObjectNumber(groupNum + blocks.length)) {
    return "no object numbers left";
  }
  const taken = takeBlocks(pdf, bodies, blocks, `${groupNum} 0 R`);
  if (typeof taken === "string") return taken;
  const { parent, updates } = taken;

  const items = blocks.map((block, index) => {
    if (!group.item) return { block, holder: groupNum };
    return { block, holder: groupNum + 1 + index };
  });
  for (const { block, holder } of items) {
    const reparented = setDictEntry(
      currentBody(pdf, bodies, updates, block),
      "P",
      `${holder} 0 R`,
    );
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

/** The block each member's content belongs to, in member order, or why one cannot be found. */
export function memberBlocks(
  nodes: StructureNodes,
  parentTree: ParentTreeWriter,
  members: readonly ContentAt[],
): number[] | string {
  const blocks: number[] = [];
  for (const { pageIndex, mcid } of members) {
    const owner = parentTree.owner(pageIndex, mcid);
    if (owner === null) return "no structure element owns a member's text";
    blocks.push(nodes.blockOf(owner));
  }
  return blocks;
}

/**
 * Take `blocks` out of their parents, putting `groupRef` where the earliest
 * of them stood among the first's parent's kids. Returns that parent, and
 * the new bodies of every parent changed, for the caller to write with its
 * own; or why it cannot. Writes nothing.
 */
export function takeBlocks(
  pdf: RawPdf,
  bodies: ReadonlyMap<number, string>,
  blocks: readonly number[],
  groupRef: string,
): { parent: number; updates: Map<number, string> } | string {
  const updates = new Map<number, string>();
  const body = (num: number) => currentBody(pdf, bodies, updates, num);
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

  const kept = parentKids.filter((kid) => !isMember(kid));
  kept.splice(at, 0, groupRef);
  const placed = setDictEntry(body(parent), "K", `[${kept.join(" ")}]`);
  if (!placed) return "a member's parent cannot be read";
  updates.set(parent, placed);
  return { parent, updates };
}

/** Object `num`'s body as a pass has it: its own `updates`, then the save's `bodies`, then the file's. */
export function currentBody(
  pdf: RawPdf,
  bodies: ReadonlyMap<number, string>,
  updates: ReadonlyMap<number, string>,
  num: number,
): string {
  return updates.get(num) ?? bodies.get(num) ?? pdf.objectBody(num) ?? "";
}

function kidList(kids: readonly string[], drop: (kid: string) => boolean) {
  return `[${kids.filter((kid) => !drop(kid)).join(" ")}]`;
}
