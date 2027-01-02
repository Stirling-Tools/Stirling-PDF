/**
 * Give a file the structure the other passes write elements into, as an
 * appended revision: a StructTreeRoot holding a Document element and an empty
 * ParentTree when the file has none, and a /StructParents key with an empty
 * ParentTree array on each page that lacks one, or names a key the ParentTree
 * has no entry for.
 */
import {
  addTreeEntries,
  firstFreeKey,
  staleKeyCheck,
} from "@editor/tools/pdfTextEditor/pdfdoc/parentTreeEntries";
import {
  indirectRef,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  appendRevision,
  plainObject,
  unusedObjectNumber,
} from "@editor/tools/pdfTextEditor/pdfdoc/revision";

/**
 * The file with a structure tree and a ParentTree array for each of
 * `pageIndices`. Null when nothing needed adding, or when `pageIndices` is
 * empty; a string saying why when the file cannot be given them.
 */
export function ensureStructureTree(
  pdf: RawPdf,
  pageIndices: Iterable<number>,
): Uint8Array | string | null {
  const catalog = pdf.objectBody(pdf.rootNum);
  if (!catalog) return "the file's catalog cannot be read";
  const treeRef = pdf.dictRef(catalog, "StructTreeRoot");
  const hasTree = pdf.valueSpan(catalog, "StructTreeRoot") !== null;
  const pages = pagesToKey(pdf, pageIndices, hasTree, treeRef);
  if (typeof pages === "string") return pages;
  if (pages.length === 0) return null;

  const bodies = new Map<number, string>();
  const allocate = (body: string): number | null => {
    const num = unusedObjectNumber(pdf, bodies);
    if (num === null) return null;
    bodies.set(num, body);
    return num;
  };

  let treeRoot = pdf.dictRef(catalog, "StructTreeRoot");
  if (treeRoot === null) {
    if (pdf.valueSpan(catalog, "StructTreeRoot")) {
      return "the file's structure tree is not an indirect object";
    }
    // Reserved, then written once the Document's number is known.
    const reservedTreeRoot = allocate("");
    if (reservedTreeRoot === null) return "no object numbers left";
    treeRoot = reservedTreeRoot;
    const documentNum = allocate(
      `<< /Type /StructElem /S /Document /P ${treeRoot} 0 R /K [] >>`,
    );
    if (documentNum === null) return "no object numbers left";
    bodies.set(
      treeRoot,
      `<< /Type /StructTreeRoot /K ${documentNum} 0 R /ParentTree << /Nums [] >> /ParentTreeNextKey 0 >>`,
    );
  }
  const rootBody = bodies.get(treeRoot) ?? pdf.objectBody(treeRoot);
  if (!rootBody) return "the file's structure tree cannot be read";

  let nextKey = firstFreeKey(pdf, rootBody);
  if (nextKey === null) return "the ParentTree cannot be read";
  const entries: string[] = [];
  for (const pageNum of pages) {
    const key = nextKey++;
    const page = setDictEntry(
      pdf.objectBody(pageNum)!,
      "StructParents",
      String(key),
    );
    if (!page) return "a page cannot be given /StructParents";
    bodies.set(pageNum, page);
    const arrayNum = allocate("[]");
    if (arrayNum === null) return "no object numbers left";
    entries.push(`${key} ${arrayNum} 0 R`);
  }

  const extended = addTreeEntries(pdf, rootBody, entries, bodies, allocate);
  if (!extended) return "the ParentTree cannot be extended";
  const root = setDictEntry(extended, "ParentTreeNextKey", String(nextKey));
  if (!root) return "the file's structure tree cannot be read";
  bodies.set(treeRoot, root);

  // /MarkInfo is left alone: a file declares itself tagged only when the
  // user says its tags are finished (markTagged).
  const named = setDictEntry(
    catalog,
    "StructTreeRoot",
    indirectRef(pdf, treeRoot),
  );
  if (!named) return "the file's catalog cannot be read";
  bodies.set(pdf.rootNum, named);

  const out = appendRevision(
    pdf,
    [...bodies].map(([num, body]) => ({ num, body: plainObject(body) })),
  );
  return out ?? "the file's cross-reference structure cannot be extended";
}

/**
 * The page objects among `pageIndices` that need a ParentTree key, in order:
 * those with no /StructParents, those whose key is stale (staleKeyCheck), or
 * every one when the file has no tree for a key to name. A stale key is
 * replaced, not filled: another page may hold it.
 */
function pagesToKey(
  pdf: RawPdf,
  pageIndices: Iterable<number>,
  hasTree: boolean,
  treeRoot: number | null,
): number[] | string {
  const pages: number[] = [];
  const rootBody = treeRoot === null ? null : pdf.objectBody(treeRoot);
  const isStale = rootBody ? staleKeyCheck(pdf, rootBody) : () => false;
  for (const pageIndex of new Set(pageIndices)) {
    const pageNum = pdf.pageNumberAt(pageIndex);
    const page = pageNum === null ? null : pdf.objectBody(pageNum);
    if (pageNum === null || !page) return "no such page";
    if (!hasTree || !pdf.valueSpan(page, "StructParents")) {
      pages.push(pageNum);
      continue;
    }
    const key = pdf.dictInt(page, "StructParents");
    if (
      treeRoot !== null &&
      key !== null &&
      !pdf.parentTreeArray(treeRoot, key) &&
      isStale(pageNum, key)
    ) {
      pages.push(pageNum);
    }
  }
  return pages.sort((a, b) => a - b);
}
