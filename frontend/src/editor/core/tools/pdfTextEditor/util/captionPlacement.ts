/**
 * Which Figure or Table text can caption: the one directly above or below it
 * on its page, with no text or image drawn between them. Vector paths are not
 * read here, so a figure drawn only with them is not found, and rules and cell
 * borders do not come between a table and its caption.
 */
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { CaptionHolder } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import type {
  PageRect,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  displayBox,
  type DisplayBox,
} from "@editor/tools/pdfTextEditor/util/elementPlacement";
import { retaggableText } from "@editor/tools/pdfTextEditor/util/textAccessibility";

/** How far (points) a caption may overlap what it captions and still read as above or below it. */
const OVERLAP = 1;

interface Content {
  mcid: number | null;
  box: DisplayBox;
  /** The Figure or Table it is part of; null for none. */
  holder: string | null;
  inCaption: boolean;
}

interface Holder {
  /** Content it owns, which the caption is addressed to. */
  mcid: number;
  box: DisplayBox;
}

/**
 * The Figure or Table without a caption directly above or below `runs`, the
 * nearer when there is one each side; null when there is none, or the runs
 * cannot be a caption: they
 * must be one block on one page that EditorDocument.canCaption accepts, or
 * one run of untagged text the session can tag.
 */
export function captionHolderFor(
  doc: EditorDocument,
  runs: readonly TextRunSnapshot[],
): CaptionHolder | null {
  const inCaption = captionText(doc, runs);
  if (!inCaption) return null;
  const { pageIndex } = runs[0];
  const content = pageContent(doc, pageIndex, inCaption);
  const [captionBox, ...rest] = content
    .filter((c) => c.inCaption)
    .map((c) => c.box);
  if (!captionBox) return null;
  const caption = rest.reduce(union, captionBox);
  const own = runs[0].mcid;
  const except = own === undefined ? null : { pageIndex, mcid: own };
  let best: { holder: Holder; gap: number; first: boolean } | null = null;
  for (const [key, holder] of holders(content)) {
    const first = caption.bottom >= holder.box.top - OVERLAP;
    const below = caption.top <= holder.box.bottom + OVERLAP;
    if (!sideBySide(caption, holder.box) || first === below) continue;
    const gap = first
      ? caption.bottom - holder.box.top
      : holder.box.bottom - caption.top;
    if (best && best.gap <= gap) continue;
    const candidate = { pageIndex, mcid: holder.mcid, first };
    if (doc.hasCaption(candidate, except)) continue;
    const between = content.some(
      (c) =>
        !c.inCaption &&
        c.holder !== key &&
        liesBetween(c.box, caption, holder.box),
    );
    if (!between) best = { holder, gap, first };
  }
  return best && { pageIndex, mcid: best.holder.mcid, first: best.first };
}

/**
 * Whether a run on the page is part of the caption `runs` would make, or null
 * when they cannot make one.
 */
function captionText(
  doc: EditorDocument,
  runs: readonly TextRunSnapshot[],
): ((runId: string, mcid: number | null) => boolean) | null {
  const [first] = runs;
  if (!first || runs.some((run) => run.pageIndex !== first.pageIndex)) {
    return null;
  }
  const { pageIndex, mcid } = first;
  const structure = doc.structure(pageIndex);
  if (mcid === undefined || !structure.owns(mcid)) {
    const taggable = runs.length === 1 && retaggableText(doc, first) !== null;
    return taggable ? (runId) => runId === first.id : null;
  }
  const blockOf = (at: number | null | undefined) =>
    at == null ? null : (structure.block(at)?.key ?? null);
  const key = blockOf(mcid);
  const oneBlock = runs.every(
    (run) => !run.inForm && blockOf(run.mcid) === key,
  );
  if (
    key === null ||
    !oneBlock ||
    structure.decorative(mcid) ||
    !doc.canCaption(pageIndex, mcid)
  ) {
    return null;
  }
  return (_, at) => blockOf(at) === key;
}

/** The page's text and images, each with the Figure or Table it is part of. */
function pageContent(
  doc: EditorDocument,
  pageIndex: number,
  inCaption: (runId: string, mcid: number | null) => boolean,
): Content[] {
  const page = doc.page(pageIndex);
  const structure = doc.structure(pageIndex);
  const holderOf = (mcid: number | null): string | null => {
    if (mcid === null || !structure.owns(mcid)) return null;
    const table = doc.table(pageIndex, mcid);
    if (table) return `table:${table.key}`;
    const block = structure.block(mcid);
    return block?.type === "Figure" && !structure.decorative(mcid)
      ? `figure:${block.key}`
      : null;
  };
  const item = (id: string, mcid: number | null, bounds: PageRect) => {
    const holder = holderOf(mcid);
    return {
      mcid,
      box: displayBox(page, bounds),
      holder,
      inCaption: holder === null && inCaption(id, mcid),
    };
  };
  return [
    ...page.runs.map((run) =>
      item(run.id, innermostMcid(run.tagMarks), run.bounds),
    ),
    ...page.images
      .filter((image) => image.containerPtr === 0)
      .map((image) => item(image.id, image.mcid, image.bounds)),
  ];
}

function holders(content: readonly Content[]): Map<string, Holder> {
  const out = new Map<string, Holder>();
  for (const { holder, mcid, box } of content) {
    if (holder === null || mcid === null) continue;
    const seen = out.get(holder);
    out.set(
      holder,
      seen ? { ...seen, box: union(seen.box, box) } : { mcid, box },
    );
  }
  return out;
}

function union(a: DisplayBox, b: DisplayBox): DisplayBox {
  return {
    left: Math.min(a.left, b.left),
    right: Math.max(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function sideBySide(a: DisplayBox, b: DisplayBox): boolean {
  return a.left < b.right && a.right > b.left;
}

/** True when `box` is drawn in the space between `caption` and `holder`, across the width they share. */
function liesBetween(
  box: DisplayBox,
  caption: DisplayBox,
  holder: DisplayBox,
): boolean {
  const upper = caption.top > holder.top ? caption : holder;
  const lower = upper === caption ? holder : caption;
  const left = Math.max(caption.left, holder.left);
  const right = Math.min(caption.right, holder.right);
  return (
    box.top > lower.top + OVERLAP &&
    box.bottom < upper.bottom - OVERLAP &&
    box.left < right &&
    box.right > left
  );
}
