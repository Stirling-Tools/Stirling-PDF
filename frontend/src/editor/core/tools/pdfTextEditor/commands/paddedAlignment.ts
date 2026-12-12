import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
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

interface InkExtent {
  penLeft: number;
  penRight: number;
  inkLeft: number;
  inkRight: number;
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
  for (const ptr of collectMemberPtrs(run)) {
    // The text page can drop a run of padding spaces altogether, so the
    // object's own box is the other record of where its pen started and ended.
    if (m.FPDFPageObj_GetBounds(ptr, box, box + 4, box + 8, box + 12)) {
      extent.penLeft = Math.min(
        extent.penLeft,
        m.pdfium.getValue(box, "float"),
      );
      extent.penRight = Math.max(
        extent.penRight,
        m.pdfium.getValue(box + 8, "float"),
      );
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

// A redraw drops the padding, so a run found padded once stays right-aligned
// for the session, or its second edit would grow rightwards out of the column.
const rightAligned = new WeakSet<TextRun>();

/** Whether `run` was found space-padded earlier, so a redraw that left it one object is still right-aligned. */
export function wasPaddedRight(run: TextRun): boolean {
  return rightAligned.has(run);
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
  if (!extent) return null;
  if (rightAligned.has(run)) return extent.inkRight;
  const em = Math.max(1, run.fontSize);
  const lead = extent.inkLeft - extent.penLeft;
  const trail = extent.penRight - extent.inkRight;
  if (lead < PADDING_EM * em || trail > TRAILING_SLACK_EM * em) return null;
  rightAligned.add(run);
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
