import type { CommentAnnotation } from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import type { LinkAnnotation } from "@editor/tools/pdfTextEditor/model/LinkAnnotation";
import type { WidgetAnnotation } from "@editor/tools/pdfTextEditor/model/WidgetAnnotation";
import type { StructureElement } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { StructureRole } from "@editor/tools/pdfTextEditor/model/structureTypes";
import {
  elementKids,
  ownsOnlyMarkedContent,
} from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import {
  StructureNodes,
  type ElementNode,
} from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";
import { staleKeyCheck } from "@editor/tools/pdfTextEditor/pdfdoc/parentTreeEntries";
import { readComments } from "@editor/tools/pdfTextEditor/pdfdoc/readComments";
import { readLinks } from "@editor/tools/pdfTextEditor/pdfdoc/readLinks";
import { readWidgets } from "@editor/tools/pdfTextEditor/pdfdoc/readWidgets";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import { isMarked } from "@editor/tools/pdfTextEditor/pdfdoc/passes/markTagged";

type ElementInfo = Omit<StructureElement, "mcids">;

/** One page's elements as its ParentTree array gives them. */
export interface FilePageStructure {
  elements: StructureElement[];
  /** The array's length; null when the page names an entry that cannot be read. */
  slotCount: number | null;
}

/** A block element, and where its text is drawn. */
export interface FileBlock extends StructureRole {
  /** Its StructureBlock key. */
  key: string;
  /** The first page drawing its text; null when it draws none. */
  pageIndex: number | null;
  /** Its MCIDs on that page, its inline elements' included. */
  mcids: number[];
  alt: string | null;
}

/** An element's /Lang, and its nearest ancestor's. */
export interface ElementLanguage {
  lang: string | null;
  inheritedLang: string | null;
  /** Parent element key; null at the top of the structure tree. */
  parent: string | null;
}

export interface FileStructure {
  /**
   * Every page with /StructParents, keyed by page index, its elements each
   * listing only the MCIDs the page's ParentTree slots give it: the lookup
   * the save addresses edits by. A page without one has no elements yet, and
   * the save gives it a ParentTree array. PDFium lists an element's MCIDs from every
   * page with no page attached, so an element spanning a page break would
   * claim another element's MCID there.
   */
  pages: Map<number, FilePageStructure>;
  /** Every block element, in the tree's reading order. */
  blocks: FileBlock[];
  /** By element key, for every element a page or block names. */
  languages: Map<string, ElementLanguage>;
  /** The link annotations the save can give an element, by page index (see readLinks). */
  links: Map<number, LinkAnnotation[]>;
  /** The widget annotations the save can give a Form element, by page index (see readWidgets). */
  widgets: Map<number, WidgetAnnotation[]>;
  /** The annotations the save can give an Annot element, by page index (see readComments). */
  comments: Map<number, CommentAnnotation[]>;
  /** Whether the file has a /StructTreeRoot at all. */
  hasTree: boolean;
  /** Whether the catalog declares the file tagged (/MarkInfo /Marked). */
  marked: boolean;
}

/**
 * The file's structure tree, empty when it has none: the save creates one
 * for the first element added. Null when the file cannot be parsed, or is
 * encrypted, whose strings would read as ciphertext.
 */
export async function readFileStructure(
  bytes: Uint8Array,
): Promise<FileStructure | null> {
  const pdf = await RawPdf.parse(bytes);
  return pdf ? fileStructureOf(pdf) : null;
}

/** As readFileStructure, from a file already parsed. */
export function fileStructureOf(pdf: RawPdf): FileStructure | null {
  if (pdf.encrypted) return null;
  const catalog = pdf.objectBody(pdf.rootNum);
  if (!catalog) return null;
  const treeRoot = pdf.dictRef(catalog, "StructTreeRoot");
  if (treeRoot === null) {
    return pdf.valueSpan(catalog, "StructTreeRoot")
      ? null
      : {
          pages: new Map(),
          blocks: [],
          languages: new Map(),
          links: readLinks(pdf, null),
          widgets: readWidgets(pdf, null),
          comments: readComments(pdf, null),
          hasTree: false,
          marked: isMarked(pdf, catalog),
        };
  }
  const rootBody = pdf.objectBody(treeRoot);
  if (!rootBody) return null;
  const nodes = new StructureNodes(pdf, rootBody);
  const nodeFor = (num: number) => nodes.node(num);

  const infos = new Map<number, ElementInfo | null>();
  const infoFor = (num: number): ElementInfo | null => {
    if (!infos.has(num)) {
      const node = nodeFor(num);
      infos.set(num, node && readElement(pdf, num, node));
    }
    return infos.get(num)!;
  };

  const isStale = staleKeyCheck(pdf, rootBody);
  const byPage = new Map<number, FilePageStructure>();
  pdf.pageNumbers().forEach((pageNum, pageIndex) => {
    const page = pdf.objectBody(pageNum);
    if (!page || !pdf.valueSpan(page, "StructParents")) return;
    const key = pdf.dictInt(page, "StructParents");
    if (key === null) {
      byPage.set(pageIndex, { elements: [], slotCount: null });
      return;
    }
    const array = pdf.parentTreeArray(treeRoot, key);
    // A stale key, as on a page merged in after its tree was written: the page has
    // no elements yet, and the save gives it a key of its own.
    if (!array && isStale(pageNum, key)) return;
    const items = array?.items;
    if (!items) {
      byPage.set(pageIndex, { elements: [], slotCount: null });
      return;
    }
    const owned = new Map<number, StructureElement>();
    items.forEach((item, mcid) => {
      const num = referencedObject(item.text);
      const info = num === null ? null : infoFor(num);
      if (num === null || !info) return;
      const element = owned.get(num) ?? { ...info, mcids: [] };
      element.mcids.push(mcid);
      owned.set(num, element);
    });
    byPage.set(pageIndex, {
      elements: [...owned.values()],
      slotCount: items.length,
    });
  });
  const blocks = readBlocks(pdf, rootBody, nodeFor, byPage);
  const languages = new Map<string, ElementLanguage>();
  for (const [num, { lang, inheritedLang, parent }] of nodes.readNodes()) {
    languages.set(String(num), {
      lang,
      inheritedLang,
      parent: parent === null ? null : String(parent),
    });
  }
  return {
    pages: byPage,
    blocks,
    languages,
    links: readLinks(pdf, treeRoot),
    widgets: readWidgets(pdf, treeRoot),
    comments: readComments(pdf, treeRoot),
    hasTree: true,
    marked: isMarked(pdf, catalog),
  };
}

/** Block elements in the depth-first /K order a reader follows. */
function readBlocks(
  pdf: RawPdf,
  rootBody: string,
  nodeFor: (num: number) => ElementNode | null,
  pages: Map<number, FilePageStructure>,
): FileBlock[] {
  const drawn = new Map<string, { pageIndex: number; mcids: number[] }>();
  for (const [pageIndex, page] of pages) {
    for (const el of page.elements) {
      const at = drawn.get(el.block.key) ?? { pageIndex, mcids: [] };
      if (at.pageIndex === pageIndex) at.mcids.push(...el.mcids);
      drawn.set(el.block.key, at);
    }
  }

  const blocks: FileBlock[] = [];
  const seen = new Set<number>();
  const visit = (body: string): void => {
    for (const kid of elementKids(pdf, body) ?? []) {
      const num = referencedObject(kid);
      if (num === null || seen.has(num)) continue;
      seen.add(num);
      const node = nodeFor(num);
      const kidBody = pdf.objectBody(num);
      if (!node || !kidBody) continue;
      const key = String(num);
      if (node.block.key === key) {
        const at = drawn.get(key);
        blocks.push({
          key,
          role: node.role,
          type: node.type,
          pageIndex: at?.pageIndex ?? null,
          mcids: at ? [...at.mcids].sort((a, b) => a - b) : [],
          alt: textEntry(pdf, kidBody, "Alt"),
        });
      }
      visit(kidBody);
    }
  };
  visit(rootBody);
  return blocks;
}

function readElement(
  pdf: RawPdf,
  num: number,
  node: ElementNode,
): ElementInfo | null {
  const body = pdf.objectBody(num);
  if (!body) return null;
  const text = (key: string) => textEntry(pdf, body, key);
  return {
    role: node.role,
    type: node.type,
    block: node.block,
    key: String(num),
    alt: text("Alt"),
    actualText: text("ActualText"),
    lang: node.lang,
    onlyMarkedContent: ownsOnlyMarkedContent(pdf, body),
  };
}

function textEntry(pdf: RawPdf, body: string, key: string): string | null {
  const value = pdf.resolve(body, key);
  return value === null ? null : decodeTextString(value.trim());
}
