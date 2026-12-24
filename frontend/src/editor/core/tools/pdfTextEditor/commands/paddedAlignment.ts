import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import type { Affine } from "@editor/tools/pdfTextEditor/types";
import {
  collectContainersByPtr,
  collectMemberPtrs,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import { chainTo } from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import { readMatrix } from "@editor/tools/pdfTextEditor/commands/textPieces";
import {
  applyAffine,
  composeAffine,
} from "@editor/tools/pdfTextEditor/model/affine";
import { readPageGlyphs } from "@editor/tools/pdfTextEditor/pdfium/drawnGlyphs";
import {
  SCRATCH,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";

// Report generators (Excel, Crystal Reports, payroll exports) right-align a
// number by drawing it after a row of spaces in one text object. The reader
// folds those spaces into one, so a redraw starts the new text where the
// padding started and the figure jumps left out of its column. The padding is
// the only alignment record the PDF holds, so it is read off the drawn glyphs.

/** Leading blank space, in ems, that marks a line as padded to the right. */
const PADDING_EM = 2;
/** Trailing blank space, in ems, past which the padding is centring, not right-alignment. */
const TRAILING_SLACK_EM = 1;
/** How far, in points, a remembered object's ink may sit from its edge and still be the line that was aligned. */
const EDGE_SLACK_PT = 0.5;

const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

interface InkExtent {
  penLeft: number;
  penRight: number;
  inkLeft: number;
  inkRight: number;
}

// Object bounds are in the space of the form that holds the object, while
// glyph boxes are in page space; without this a translated form's offset reads
// as leading padding.
function formToPage(
  doc: EditorDocument,
  page: Page,
  form: number,
  cache: Map<number, Affine>,
): Affine {
  if (!form) return IDENTITY;
  const known = cache.get(form);
  if (known) return known;
  let toPage = IDENTITY;
  for (const ptr of chainTo(doc.module, page.pagePtr, form) ?? []) {
    const mx = readMatrix(doc.module, ptr);
    if (!mx) continue;
    toPage = composeAffine(toPage, {
      a: mx[0],
      b: mx[1],
      c: mx[2],
      d: mx[3],
      e: mx[4],
      f: mx[5],
    });
  }
  cache.set(form, toPage);
  return toPage;
}

function inkExtent(
  doc: EditorDocument,
  page: Page,
  run: TextRun,
): InkExtent | null {
  const m = doc.module;
  const textPage = m.FPDFText_LoadPage(page.pagePtr);
  if (!textPage) return null;
  let glyphs;
  try {
    glyphs = readPageGlyphs(m, textPage);
  } finally {
    m.FPDFText_ClosePage(textPage);
  }
  if (!glyphs) return null;
  const extent: InkExtent = {
    penLeft: Infinity,
    penRight: -Infinity,
    inkLeft: Infinity,
    inkRight: -Infinity,
  };
  const box = scratchPtr(m, SCRATCH.paddedBbox, 16);
  const containers = collectContainersByPtr(run);
  const transforms = new Map<number, Affine>();
  for (const ptr of collectMemberPtrs(run)) {
    // The text page can drop a run of padding spaces altogether, so the
    // object's own box is the other record of where its pen started and ended.
    if (m.FPDFPageObj_GetBounds(ptr, box, box + 4, box + 8, box + 12)) {
      const [l, b, r, t] = [0, 4, 8, 12].map((o) =>
        m.pdfium.getValue(box + o, "float"),
      );
      const toPage = formToPage(
        doc,
        page,
        containers.get(ptr) ?? 0,
        transforms,
      );
      const xs = [
        applyAffine(toPage, l, b).x,
        applyAffine(toPage, r, b).x,
        applyAffine(toPage, l, t).x,
        applyAffine(toPage, r, t).x,
      ];
      extent.penLeft = Math.min(extent.penLeft, ...xs);
      extent.penRight = Math.max(extent.penRight, ...xs);
    }
    for (const glyph of glyphs.byObject.get(ptr) ?? []) {
      extent.penLeft = Math.min(extent.penLeft, glyph.left);
      extent.penRight = Math.max(extent.penRight, glyph.right);
      if (glyph.text.trim() === "") continue;
      extent.inkLeft = Math.min(extent.inkLeft, glyph.left);
      extent.inkRight = Math.max(extent.inkRight, glyph.right);
    }
  }
  return Number.isFinite(extent.inkRight) ? extent : null;
}

// A redraw drops the padding, so a line found padded once stays right-aligned
// for the session, or its next edit would grow rightwards out of the column.
// The run holds the edge through an edit that empties it; the drawn objects
// hold it through a regrouping, which replaces every run on the page.
const runEdges = new WeakMap<TextRun, number>();
const objectEdges = new WeakMap<Page, Map<number, number>>();

function rememberedObjectEdge(page: Page, run: TextRun): number | null {
  const edges = objectEdges.get(page);
  const ptrs = collectMemberPtrs(run);
  if (!edges || ptrs.length === 0) return null;
  const found = ptrs.map((ptr) => edges.get(ptr));
  const edge = found[0];
  if (edge === undefined || found.some((e) => e !== edge)) return null;
  return edge;
}

/** Whether `run` was found space-padded earlier, so a redraw that left it one object is still right-aligned. */
export function wasPaddedRight(page: Page, run: TextRun): boolean {
  return runEdges.has(run) || rememberedObjectEdge(page, run) !== null;
}

/** Record that `run`, as drawn now, ends on `edge`, so later edits and a regrouped copy of it keep that edge. */
export function rememberRightEdge(
  page: Page,
  run: TextRun,
  edge: number,
): void {
  runEdges.set(run, edge);
  let edges = objectEdges.get(page);
  if (!edges) objectEdges.set(page, (edges = new Map()));
  for (const ptr of collectMemberPtrs(run)) edges.set(ptr, edge);
}

/** Carry a remembered edge along when `run` is moved `dx` points across, so the next edit ends where the run now is. */
export function shiftRememberedEdge(
  page: Page,
  run: TextRun,
  dx: number,
): void {
  if (dx === 0) return;
  const known = runEdges.get(run);
  if (known !== undefined) runEdges.set(run, known + dx);
  const edges = objectEdges.get(page);
  if (!edges) return;
  for (const ptr of new Set(collectMemberPtrs(run))) {
    const edge = edges.get(ptr);
    if (edge !== undefined) edges.set(ptr, edge + dx);
  }
}

/**
 * The right edge of a space-padded, right-aligned line's visible text, or null
 * when the line is not set that way. Read before the edit: it is the edge the
 * edited text must end on.
 */
export function paddedRightEdge(
  doc: EditorDocument,
  page: Page,
  run: TextRun,
): number | null {
  const extent = inkExtent(doc, page, run);
  const known = runEdges.get(run);
  if (known !== undefined) return extent ? extent.inkRight : known;
  if (!extent) return null;
  // A pointer PDFium reused for an unrelated object is told apart by its ink not sitting on the edge.
  const fromObjects = rememberedObjectEdge(page, run);
  if (
    fromObjects !== null &&
    Math.abs(extent.inkRight - fromObjects) <= EDGE_SLACK_PT
  ) {
    runEdges.set(run, extent.inkRight);
    return extent.inkRight;
  }
  const em = Math.max(1, run.fontSize);
  const lead = extent.inkLeft - extent.penLeft;
  const trail = extent.penRight - extent.inkRight;
  if (lead < PADDING_EM * em || trail > TRAILING_SLACK_EM * em) return null;
  runEdges.set(run, extent.inkRight);
  return extent.inkRight;
}

/** Horizontal move that puts the run's visible text back on `edge`; 0 when it is already there or unreadable. */
export function shiftToRightEdge(
  doc: EditorDocument,
  page: Page,
  run: TextRun,
  edge: number,
): number {
  const extent = inkExtent(doc, page, run);
  if (!extent) return 0;
  const dx = edge - extent.inkRight;
  return Math.abs(dx) < 0.01 ? 0 : dx;
}
