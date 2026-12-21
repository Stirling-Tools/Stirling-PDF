/**
 * Which Figure or Table text can caption: the nearest one on its page. Vector
 * paths are not read here, so a figure drawn only with them is not found.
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
import { taggedTogether } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";

/** The furthest (points) a caption's text may be from what it captions. */
const NEAR = 72;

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
 * The nearest Figure or Table without a caption to `runs`, read first when
 * the text sits above its middle; null when none is NEAR, or the runs cannot
 * be a caption: they must be one block on one page that
 * EditorDocument.canCaption accepts, or one run of untagged text the session
 * can tag.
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
  let best: { holder: Holder; distance: number } | null = null;
  for (const holder of holders(content).values()) {
    const distance = gap(caption, holder.box);
    if (distance > NEAR || (best && best.distance <= distance)) continue;
    const candidate = { pageIndex, mcid: holder.mcid, first: false };
    if (doc.hasCaption(candidate, except)) continue;
    if (except && doc.encloses(candidate, except.pageIndex, except.mcid)) {
      continue;
    }
    best = { holder, distance };
  }
  if (!best) return null;
  const middle = (box: DisplayBox) => (box.top + box.bottom) / 2;
  const first = middle(caption) > middle(best.holder.box);
  return { pageIndex, mcid: best.holder.mcid, first };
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
    // Tagging it would take whatever it shares a mark list with into the caption.
    const together =
      runs.length === 1 ? taggedTogether(doc, pageIndex, first.id) : null;
    const alone =
      together?.imageIds.length === 0 && together.runIds.length === 1;
    return alone ? (runId) => runId === first.id : null;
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

/** The shortest distance between two boxes; 0 when they touch or overlap. */
function gap(a: DisplayBox, b: DisplayBox): number {
  const across = Math.max(0, a.left - b.right, b.left - a.right);
  const down = Math.max(0, a.bottom - b.top, b.bottom - a.top);
  return Math.hypot(across, down);
}
