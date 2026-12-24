import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { FontPickFailure } from "@editor/tools/pdfTextEditor/hooks/useSelectionActions";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import { isScanRun } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import {
  collectContainersByPtr,
  collectMemberPtrs,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import type { RGBA } from "@editor/tools/pdfTextEditor/types";
import { BLACK } from "@editor/tools/pdfTextEditor/model/Color";
import { readTextSource } from "@editor/tools/pdfTextEditor/commands/textPieces";
import { documentFontIdAt } from "@editor/tools/pdfTextEditor/util/documentFontStyle";
import { fontIsReusable } from "@editor/tools/pdfTextEditor/charcode/FontHelpers";
import { lettersWithoutGlyph } from "@editor/tools/pdfTextEditor/charcode/fontGlyphs";
import { fallbackFamilyFor } from "@editor/tools/pdfTextEditor/util/fontCapability";
import { ALNUM_LETTERS } from "@editor/tools/pdfTextEditor/util/pageFonts";
import {
  documentFontHandle,
  familyOf,
  isDocumentFontId,
} from "@editor/tools/pdfTextEditor/util/fontFamily";

/**
 * The style a new text box starts in. `family` is in the form the font picker
 * passes to `changeFontFamily`: a `pdf:` font id for a font of the document,
 * otherwise a plain family name. `size` is the on-page size in points.
 */
export interface NewTextStyle {
  family: string;
  size: number;
}

export const FALLBACK_NEW_TEXT_STYLE: NewTextStyle = {
  family: "Helvetica",
  size: 12,
};

// Held per document rather than in storage: a pdf: font id is only valid in
// the document that carries it, and another document should start from its
// own text.
const picked = new WeakMap<
  EditorDocument,
  Partial<NewTextStyle & { fill: RGBA }>
>();

/**
 * Remembers `family`, in the form the font picker passes, as the font of the
 * next new text box in `doc`; a null `doc` is ignored. A document font that
 * cannot take new text is remembered as the family that stands in for it, so
 * the pick still holds on a page that does not draw with that font.
 */
export function rememberNewTextFamily(
  doc: EditorDocument | null,
  family: string,
): void {
  if (!doc) return;
  picked.set(doc, {
    ...picked.get(doc),
    family: startingFamily(doc.module, family),
  });
}

/** Remembers `fill`, drawn opaque, as the colour of the next new text box in `doc`; a null `doc` is ignored. */
export function rememberNewTextFill(
  doc: EditorDocument | null,
  fill: RGBA,
): void {
  if (!doc) return;
  picked.set(doc, { ...picked.get(doc), fill: { ...fill, a: 255 } });
}

/** Remembers `size`, in points, as the size of the next new text box in `doc`; a null `doc` or a size that is not positive is ignored. */
export function rememberNewTextSize(
  doc: EditorDocument | null,
  size: number,
): void {
  if (!doc || !(size > 0)) return;
  picked.set(doc, { ...picked.get(doc), size });
}

/** The text colour the user last picked in this document, else black. */
export function newTextFill(doc: EditorDocument): RGBA {
  return { ...(picked.get(doc)?.fill ?? BLACK) };
}

/** The warning owed when the font a new text box was given did not apply: none for a closest match, and none for a font the user did not pick. */
export function newTextFontWarning(
  failure: FontPickFailure | null,
  familyPicked: boolean,
): FontPickFailure | null {
  return familyPicked && failure !== "closestMatch" ? failure : null;
}

interface DrawnText {
  fontId: string;
  /** The PDFium font handle, or 0 when the text could not be read per object. */
  font: number;
  size: number;
  chars: number;
}

/**
 * The text of a run split by the objects that draw it. A grouped line or
 * paragraph keeps the font of its first object, so a bold lead-in would
 * otherwise claim every character of the line. A run drawn from more than one
 * form is counted whole at its own size: the form scale is read off its first
 * object, so it would misjudge members drawn by another form.
 */
function drawnTextOf(
  doc: EditorDocument,
  textPage: number,
  run: TextRun,
): DrawnText[] {
  const m = doc.module;
  const pieces: DrawnText[] = [];
  const scale = scaleOntoPage(m, run);
  const oneForm = new Set(collectContainersByPtr(run).values()).size <= 1;
  for (const ptr of oneForm ? collectMemberPtrs(run) : []) {
    const source = readTextSource(m, ptr);
    if (!source) continue;
    // Bytes of UTF-16 including the terminator; the length is returned however small the buffer.
    const bytes = m.FPDFTextObj_GetText(ptr, textPage, 0, 0);
    const chars = Math.max(0, bytes / 2 - 1);
    if (chars === 0) continue;
    pieces.push({
      fontId: documentFontIdAt(source.font) ?? run.fontId,
      font: source.font,
      size: source.size * matrixScale(source.matrix) * scale,
      chars,
    });
  }
  if (pieces.length > 0) return pieces;
  return [
    {
      fontId: run.fontId,
      font: documentFontHandle(run.fontId),
      size: run.fontSize,
      chars: run.text.trim().length,
    },
  ];
}

function matrixScale([a, b]: Float32Array): number {
  return Math.hypot(a, b) || 1;
}

// A text object's matrix is local to the form that draws it, while run.fontSize
// is the size on the page, so the two give the scale of the forms in between.
function scaleOntoPage(m: WrappedPdfiumModule, run: TextRun): number {
  const own = readTextSource(m, run.pdfiumObjPtr);
  const localSize = own ? own.size * matrixScale(own.matrix) : 0;
  return localSize > 0 ? run.fontSize / localSize : 1;
}

function pickerFamily(fontId: string): string {
  return isDocumentFontId(fontId) ? fontId : familyOf(fontId);
}

// A font the PDF does not embed is drawn by a PDFium stand-in that new text
// cannot be written with; a subset holds only the letters the document used,
// tagged as one or not, so text typed in it comes out in two fonts; a Type 3
// font has no font program to lay new text out with.
function takesNewText(m: WrappedPdfiumModule, font: number): boolean {
  return (
    font !== 0 &&
    m.FPDFFont_GetIsEmbedded(font) === 1 &&
    fontIsReusable(m, font) &&
    lettersWithoutGlyph(m, font, ALNUM_LETTERS).length === 0
  );
}

// A font that cannot take new text gives way to the family an edit draws its
// missing letters in, so a new box matches the edited lines around it.
function startingFamily(m: WrappedPdfiumModule, family: string): string {
  return isDocumentFontId(family) &&
    !takesNewText(m, documentFontHandle(family))
    ? fallbackFamilyFor(family)
    : family;
}

// Half-point steps, but never down to zero for very small text.
function roundedSize(size: number): number {
  return Math.round(size * 2) / 2 || size;
}

interface PageText {
  body: NewTextStyle | null;
  fonts: Set<number>;
}

interface Tally {
  fontId: string;
  size: number;
  chars: number;
}

function readPageText(doc: EditorDocument, page: Page): PageText {
  const m = doc.module;
  const tally = new Map<string, Tally>();
  const fonts = new Set<number>();
  let body: Tally | null = null;
  const textPage = m.FPDFText_LoadPage(page.pagePtr);
  try {
    for (const run of page.runs) {
      if (isScanRun(run)) continue;
      for (const piece of drawnTextOf(doc, textPage, run)) {
        if (piece.font) fonts.add(piece.font);
        if (!(piece.size > 0) || piece.chars === 0) continue;
        const size = roundedSize(piece.size);
        const key = `${piece.fontId}\u0000${size}`;
        const entry = tally.get(key) ?? {
          fontId: piece.fontId,
          size,
          chars: 0,
        };
        entry.chars += piece.chars;
        tally.set(key, entry);
        if (!body || entry.chars > body.chars) body = entry;
      }
    }
  } finally {
    if (textPage) m.FPDFText_ClosePage(textPage);
  }
  return {
    body: body
      ? {
          family: startingFamily(m, pickerFamily(body.fontId)),
          size: body.size,
        }
      : null,
    fonts,
  };
}

/**
 * The font and size that draw the most characters on the page, or null for a
 * page with no editable text. A document font that cannot take new text (one
 * that is not embedded, a subset, a Type 3 font) is given as the family the
 * editor completes it with.
 */
export function bodyTextStyle(
  doc: EditorDocument,
  page: Page,
): NewTextStyle | null {
  return readPageText(doc, page).body;
}

/**
 * What the user last picked in this document, filled in from the page's own
 * text, then the fallback. `familyPicked` tells whether the family is a pick.
 */
export function newTextStyle(
  doc: EditorDocument,
  page: Page,
): NewTextStyle & { familyPicked: boolean } {
  const { body, fonts } = readPageText(doc, page);
  const base = body ?? FALLBACK_NEW_TEXT_STYLE;
  const { family, size } = picked.get(doc) ?? {};
  // A document font's handle is only valid while some object draws with it,
  // so a picked one is reused only on a page that still does.
  const usable =
    family !== undefined &&
    (!isDocumentFontId(family) || fonts.has(documentFontHandle(family)));
  return {
    family: usable ? family : base.family,
    size: size ?? base.size,
    familyPicked: usable,
  };
}
