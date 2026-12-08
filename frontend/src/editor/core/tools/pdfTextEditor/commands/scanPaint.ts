import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import {
  RENDER_MODE_INVISIBLE,
  type PageRect,
} from "@editor/tools/pdfTextEditor/types";
import { BLACK, WHITE } from "@editor/tools/pdfTextEditor/model/Color";
import {
  applyTagMarks,
  markArtifact,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { uniformTags } from "@editor/tools/pdfTextEditor/model/TextTags";
import { capturePatch } from "@editor/tools/pdfTextEditor/pdfium/BackgroundSampler";
import {
  emitTextLine,
  measureObjBoundsPt,
  measureObjSpanPt,
  removeAndDestroyObject,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import {
  blurRgba,
  opaqueStroke,
  placeText,
  toInkOnly,
  type Placement,
} from "@editor/tools/pdfTextEditor/commands/scanStyle";
import type { ScanStyle } from "@editor/tools/pdfTextEditor/commands/scanFit";
import type {
  ComposedText,
  GlyphAtlas,
} from "@editor/tools/pdfTextEditor/commands/scanGlyphs";
import { transformObject } from "@editor/tools/pdfTextEditor/util/objectTransform";
import {
  createBitmapImageObject,
  type DecodedImage,
} from "@editor/utils/pdfiumBitmapUtils";

const MIN_WORD_GAP = 0.15;
const MAX_SQUEEZE = 0.85;

export interface Canvas {
  doc: EditorDocument;
  page: Page;
  tagMarks: readonly TagMark[];
  created: number[];
  textPtrs: number[];
  searchableFontPtr: number;
}

/**
 * Draws a picture of words in the scan's own ink. It is marked an artifact: the
 * invisible text emitted beside it carries the words and their tags, and a
 * figure tag would ask for a description of text.
 */
export function pasteImage(
  canvas: Canvas,
  img: DecodedImage,
  rect: PageRect,
): number {
  const { doc, page } = canvas;
  const ptr = createBitmapImageObject(
    doc.module,
    doc.docPtr,
    page.pagePtr,
    img,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  );
  if (!ptr) return 0;
  markArtifact(doc.module, doc.docPtr, ptr);
  doc.module.FPDFPage_InsertObject(page.pagePtr, ptr);
  canvas.created.push(ptr);
  return ptr;
}

export interface SearchableFont {
  originalFontPtr: number;
  family: string;
}

export interface Span {
  left: number;
  right: number;
}

/** Where a word's letters end in its box: OCR may box a word with its trailing space, and the letters take their share of it. */
export function lettersRight(word: {
  text: string;
  x: number;
  right: number;
}): number {
  const letters = word.text.trimEnd().length;
  if (letters === 0 || letters === word.text.length) return word.right;
  return word.x + ((word.right - word.x) * letters) / word.text.length;
}

export function invisibleText(
  canvas: Canvas,
  text: string,
  span: Span,
  baseline: number,
  fontSize: number,
  font: SearchableFont,
): number[] {
  const m = canvas.doc.module;
  const letterSpan = {
    left: span.left,
    right: lettersRight({ text, x: span.left, right: span.right }),
  };
  const ptrs = emitTextLine({
    doc: canvas.doc,
    page: canvas.page,
    text,
    x: span.left,
    y: baseline,
    fontSize,
    fill: BLACK,
    originalFontPtr: font.originalFontPtr,
    fallbackFamily: font.family,
    renderMode: RENDER_MODE_INVISIBLE,
    tags: uniformTags(canvas.tagMarks),
    // A word keeps its trailing space, as OCR wrote it: the gap alone is too narrow to read back as one.
    oneObject: !/\s/.test(text.trimEnd()),
  });
  opaqueStroke(m, ptrs);
  scaleToSpan(m, ptrs, () => letterSpan);
  return ptrs;
}

// Stretch drawn text along x so its measured span becomes `target(span)`; null leaves it alone.
function scaleToSpan(
  m: EditorDocument["module"],
  ptrs: number[],
  target: (drawn: Span) => Span | null,
): void {
  const drawn = measureObjSpanPt(m, ptrs);
  if (!drawn || drawn.right - drawn.left < 1e-3) return;
  const to = target(drawn);
  if (!to || to.right <= to.left) return;
  const sx = (to.right - to.left) / (drawn.right - drawn.left);
  for (const p of ptrs)
    transformObject(m, p, sx, 0, 0, 1, to.left - sx * drawn.left, 0);
}

export function emitSearchable(
  canvas: Canvas,
  text: string,
  span: Span,
  baseline: number,
  fontSize: number,
  font: SearchableFont,
): void {
  const ptrs = invisibleText(canvas, text, span, baseline, fontSize, font);
  canvas.created.push(...ptrs);
  canvas.textPtrs.push(...ptrs);
}

export function squeezeToFit(
  left: number,
  right: number,
  limit: number,
): number {
  return right <= limit || limit <= left
    ? 1
    : Math.max(MAX_SQUEEZE, (limit - left) / (right - left));
}

export const wordGap = (size: number) => Math.max(1, size * MIN_WORD_GAP);

export function drawFromAtlas(
  canvas: Canvas,
  atlas: GlyphAtlas,
  glyphs: ComposedText,
  text: string,
  start: number,
  baseline: number,
  style: ScanStyle,
  limit: number,
): boolean {
  const left = start - glyphs.inkLeft / atlas.scale;
  const width = glyphs.width / atlas.scale;
  const squeeze = squeezeToFit(left, left + width, limit);
  const img = pasteImage(canvas, glyphs, {
    x: left,
    y: baseline - atlas.descent,
    width: width * squeeze,
    height: glyphs.height / atlas.scale,
  });
  if (!img) return false;
  const ink = {
    left: left + (glyphs.inkLeft / atlas.scale) * squeeze,
    right: left + (glyphs.inkRight / atlas.scale) * squeeze,
  };
  emitSearchable(canvas, text, ink, baseline, style.fontSize, {
    originalFontPtr: canvas.searchableFontPtr,
    family: style.family,
  });
  return true;
}

export function drawInFont(
  canvas: Canvas,
  text: string,
  x: number,
  inkLeft: number,
  baseline: number,
  style: ScanStyle,
  limit: number,
): void {
  const { doc, page } = canvas;
  const placement: Placement = {
    text,
    x,
    baseline,
    family: style.family,
    size: style.fontSize,
    stretch: style.stretch,
    inkLeft,
    fill: style.ink,
    weight: style.weight,
    hollow: style.hollow,
  };
  const softened =
    style.softness > 0 ? softenedCopy(canvas, placement, style, limit) : null;
  if (softened) {
    emitSearchable(canvas, text, softened, baseline, style.fontSize, {
      originalFontPtr: canvas.searchableFontPtr,
      family: style.family,
    });
    return;
  }
  const ptrs = placeText(doc, page, placement);
  // The OCR words this replaces leave the page, so the drawn copy carries their tags.
  applyTagMarks(doc.module, doc.docPtr, ptrs, canvas.tagMarks);
  keepClear(doc.module, ptrs, limit);
  canvas.created.push(...ptrs);
  canvas.textPtrs.push(...ptrs);
}

function keepClear(
  m: EditorDocument["module"],
  ptrs: number[],
  limit: number,
): void {
  if (limit === Infinity) return;
  scaleToSpan(m, ptrs, (drawn) => {
    const scale = squeezeToFit(drawn.left, drawn.right, limit);
    if (scale === 1) return null;
    return {
      left: drawn.left,
      right: drawn.left + (drawn.right - drawn.left) * scale,
    };
  });
}

// Crisp vector text stands out on a blurry scan, so blurry blocks get typed words as a picture softened to match.
function softenedCopy(
  canvas: Canvas,
  placement: Placement,
  style: ScanStyle,
  limit: number,
): Span | null {
  const { doc, page } = canvas;
  const m = doc.module;
  const sheet = doc.scratchPageFor(page);
  const ptrs = placeText(sheet.doc, sheet.page, { ...placement, fill: BLACK });
  try {
    keepClear(m, ptrs, limit);
    const box = measureObjBoundsPt(m, ptrs);
    if (!box) return null;
    const margin =
      style.softness / 4 + Math.max(style.weight, style.hollow) / 2 + 0.25;
    const patch = capturePatch(m, sheet.page, {
      x: box.left - margin,
      y: box.bottom - margin,
      width: box.right - box.left + margin * 2,
      height: box.top - box.bottom + margin * 2,
    });
    if (!patch) return null;
    blurRgba(patch, style.softness);
    toInkOnly(patch, WHITE);
    for (let i = 0; i < patch.rgba.length; i += 4)
      patch.rgba.set([placement.fill.r, placement.fill.g, placement.fill.b], i);
    return pasteImage(canvas, patch, patch.rect)
      ? { left: box.left, right: box.right }
      : null;
  } finally {
    for (const p of ptrs) removeAndDestroyObject(m, sheet.page.pagePtr, p);
  }
}
