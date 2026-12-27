/**
 * Where an element added for untagged content goes in the reading order:
 * after the tagged content closest before it as the page displays it, read
 * top to bottom and then left to right. The content order cannot say this: an
 * inserted image is drawn last whatever its position on the page.
 */
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { innermostMcid } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import type { PageRect } from "@editor/tools/pdfTextEditor/types";

/** Tops this close (points) read as one line. */
const SAME_LINE = 2;

/** A rect as the page displays it, y-up. */
export interface DisplayBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Page-level content with an MCID, and where it is drawn. */
export interface TaggedContent {
  mcid: number;
  bounds: PageRect;
}

/**
 * The MCID of the tagged content read last before `target`, or null when none
 * precedes it. Content in the target's column wins over content beside it, so
 * an element under a paragraph follows that paragraph and not the one across
 * the gutter.
 */
export function precedingTaggedMcid(
  page: Page,
  target: TaggedContent,
): number | null {
  return lastTaggedBefore(page, displayBox(page, target.bounds), target.mcid);
}

/**
 * The MCID of the tagged content read last before an annotation drawn in
 * `rect`, as precedingTaggedMcid reads it. The annotation's line is its
 * middle: a form field's box is taller than the text beside it, and a
 * highlight's covers the text it marks.
 */
export function taggedMcidBeforeAnnotation(
  page: Page,
  rect: PageRect,
): number | null {
  const box = displayBox(page, rect);
  return lastTaggedBefore(page, { ...box, top: (box.top + box.bottom) / 2 });
}

function lastTaggedBefore(
  page: Page,
  box: DisplayBox,
  except?: number,
): number | null {
  const before = taggedContent(page)
    .filter((c) => c.mcid !== except)
    .map((c) => ({ mcid: c.mcid, box: displayBox(page, c.bounds) }))
    .filter((c) => readsBefore(c.box, box));
  const inColumn = before.filter(
    (c) => c.box.left < box.right && c.box.right > box.left,
  );
  const pool = inColumn.length > 0 ? inColumn : before;
  let last: (typeof pool)[number] | null = null;
  for (const content of pool) {
    if (!last || readsBefore(last.box, content.box)) last = content;
  }
  return last?.mcid ?? null;
}

/** The tagged content the page draws itself, text, images and shapes alike, top to bottom then left to right. */
export function taggedContentInReadingOrder(page: Page): TaggedContent[] {
  return taggedContent(page)
    .map((content) => ({ content, box: displayBox(page, content.bounds) }))
    .sort((a, b) => readingOrder(a.box, b.box))
    .map(({ content }) => content);
}

// Content in a form XObject is left out: its MCIDs number the form's own
// marked content, not the page's.
function taggedContent(page: Page): TaggedContent[] {
  const content: TaggedContent[] = [];
  for (const run of page.runs) {
    const mcid = innermostMcid(run.tagMarks);
    if (mcid !== null && !run.containerPtr) {
      content.push({ mcid, bounds: run.bounds });
    }
  }
  for (const object of [...page.images, ...page.shapes]) {
    if (object.mcid === null || object.containerPtr !== 0) continue;
    content.push({ mcid: object.mcid, bounds: object.bounds });
  }
  return content;
}

function readsBefore(a: DisplayBox, b: DisplayBox): boolean {
  if (Math.abs(a.top - b.top) > SAME_LINE) return a.top > b.top;
  return a.left < b.left;
}

function readingOrder(a: DisplayBox, b: DisplayBox): number {
  if (readsBefore(a, b)) return -1;
  if (readsBefore(b, a)) return 1;
  return 0;
}

/** The rect's bounds as displayed, y-up, so a /Rotate page reads as it is shown. */
export function displayBox(
  page: Pick<Page, "display">,
  rect: PageRect,
): DisplayBox {
  const corners = [
    page.display.apply(rect.x, rect.y),
    page.display.apply(rect.x + rect.width, rect.y),
    page.display.apply(rect.x, rect.y + rect.height),
    page.display.apply(rect.x + rect.width, rect.y + rect.height),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.max(...ys),
    bottom: Math.min(...ys),
  };
}
