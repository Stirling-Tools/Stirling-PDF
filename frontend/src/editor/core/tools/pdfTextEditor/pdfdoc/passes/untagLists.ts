/**
 * Replacing a list the file tags with paragraphs, the lists nested in its
 * items with it.
 */
import { isInlineType } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  indirectRef,
  referencedObject,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { kidElements } from "@editor/tools/pdfTextEditor/pdfdoc/readTables";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import { unwrappable } from "@editor/tools/pdfTextEditor/pdfdoc/passes/unwrapElements";

/**
 * Replace the outermost list holding element `owner` with its content, in
 * its place among its parent's kids.
 */
export function replaceListWithParagraphs(
  pdf: RawPdf,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  owner: number,
): string | number[] {
  const body = (num: number) => bodies.get(num) ?? pdf.objectBody(num);
  const listNum = outermostList(nodes, owner);
  const listBody = listNum === null ? null : body(listNum);
  if (listNum === null || !listBody) return "its content is in no list";
  const parentNum = pdf.dictRef(listBody, "P");
  const parentBody = parentNum === null ? null : body(parentNum);
  const parentKids = parentBody ? elementKids(pdf, parentBody) : null;
  const at =
    parentKids?.findIndex((kid) => referencedObject(kid) === listNum) ?? -1;
  if (parentNum === null || !parentBody || !parentKids || at < 0) {
    return "the list's parent cannot be read";
  }
  const parentRef = indirectRef(pdf, parentNum);
  const written = new Map<number, string>();
  const moved: number[] = [];
  const spans: number[] = [];
  const typeOf = (num: number | null) =>
    num === null ? null : (nodes.node(num)?.type ?? null);

  const moveUp = (num: number, paragraphKids?: string[]): boolean => {
    const own = body(num);
    let updated = own && nodes.keepingLanguage(num, own, parentNum);
    updated = updated && setDictEntry(updated, "P", parentRef);
    if (updated && paragraphKids) {
      updated = setDictEntry(updated, "S", "/P");
      updated =
        updated && setDictEntry(updated, "K", `[${paragraphKids.join(" ")}]`);
    }
    if (!updated) return false;
    written.set(num, updated);
    moved.push(num);
    return true;
  };
  // A list's kids are elements: content of its own would be left in no element.
  const flattenList = (num: number): boolean => {
    const kids = elementKids(pdf, body(num) ?? "");
    if (!kids || kids.some((kid) => typeOf(referencedObject(kid)) === null)) {
      return false;
    }
    return kidElements(pdf, body, num).every((kid) => {
      if (typeOf(kid) === "LI") return flattenItem(kid);
      return typeOf(kid) === "L" ? flattenList(kid) : moveUp(kid);
    });
  };
  const moveBlock = (num: number) => () =>
    typeOf(num) === "L" ? flattenList(num) : moveUp(num);
  /**
   * The Lbl or LBody `num` as a Span of its item's P, its blocks left to
   * `after`; false when it holds nothing else, which drops it, and null when
   * it cannot be read.
   */
  const itemPart = (num: number, after: (() => boolean)[]): boolean | null => {
    const own = body(num);
    const kids = own ? elementKids(pdf, own) : null;
    if (!own || !kids) return null;
    const inline: string[] = [];
    for (const kid of kids) {
      const child = referencedObject(kid);
      const type = typeOf(child);
      if (type === null || isInlineType(type)) inline.push(kid);
      else after.push(moveBlock(child!));
    }
    if (inline.length === 0) return false;
    let updated = setDictEntry(own, "S", "/Span");
    if (updated && inline.length < kids.length) {
      updated = setDictEntry(updated, "K", `[${inline.join(" ")}]`);
    }
    if (!updated) return null;
    written.set(num, updated);
    if (unwrappable(pdf, updated) && !carriesMeaning(pdf, updated)) {
      spans.push(num);
    }
    return true;
  };
  const flattenItem = (num: number): boolean => {
    const kids = elementKids(pdf, body(num) ?? "");
    if (!kids) return false;
    const inline: string[] = [];
    const after: (() => boolean)[] = [];
    for (const kid of kids) {
      const child = referencedObject(kid);
      const type = typeOf(child);
      if (type === "Lbl" || type === "LBody") {
        const keeps = itemPart(child!, after);
        if (keeps === null) return false;
        if (keeps) inline.push(kid);
      } else if (type === null || isInlineType(type)) {
        inline.push(kid);
      } else {
        after.push(moveBlock(child!));
      }
    }
    const placed = inline.length === 0 || moveUp(num, inline);
    return placed && after.every((step) => step());
  };

  if (!flattenList(listNum)) return "a list element cannot be read";
  parentKids.splice(at, 1, ...moved.map((num) => indirectRef(pdf, num)));
  const parent = setDictEntry(parentBody, "K", `[${parentKids.join(" ")}]`);
  if (!parent) return "the list's parent cannot be read";
  for (const [num, updated] of written) bodies.set(num, updated);
  bodies.set(parentNum, parent);
  nodes.forget(written.keys());
  return spans;
}

function outermostList(nodes: StructureNodes, num: number): number | null {
  let list: number | null = null;
  const seen = new Set<number>();
  for (let at: number | null = num; at !== null && !seen.has(at);) {
    seen.add(at);
    const node = nodes.node(at);
    if (!node) break;
    if (node.type === "L") list = at;
    at = node.parent;
  }
  return list;
}

/**
 * True when an element of body `body` says something of its content, which
 * removing it would lose: its language, alternate or replacement text, or
 * expansion.
 */
function carriesMeaning(pdf: RawPdf, body: string): boolean {
  return ["Lang", "Alt", "ActualText", "E"].some(
    (key) => pdf.valueSpan(body, key) !== null,
  );
}
