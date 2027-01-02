import { claimFormNodes } from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import {
  readPageGlyphs,
  type PageGlyphs,
} from "@editor/tools/pdfTextEditor/pdfium/drawnGlyphs";
import { readObjectTexts } from "@editor/tools/pdfTextEditor/pdfium/objectTexts";
import {
  drawnCodePoint,
  drawnText,
} from "@editor/tools/pdfTextEditor/pdfium/lineEndHyphen";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  sourceObjectPtrs,
  TextRun,
} from "@editor/tools/pdfTextEditor/model/TextRun";
import { ImageObject } from "@editor/tools/pdfTextEditor/model/ImageObject";
import { readImageClip } from "@editor/tools/pdfTextEditor/util/imageClip";
import { ShapeObject } from "@editor/tools/pdfTextEditor/model/ShapeObject";
import { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { PageStructure } from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  LineGrouper,
  lineFontIds,
  type BlockKey,
} from "@editor/tools/pdfTextEditor/pdfium/LineGrouper";
import { ParagraphGrouper } from "@editor/tools/pdfTextEditor/pdfium/ParagraphGrouper";
import {
  speckShare,
  wordsOnSolidFill,
} from "@editor/tools/pdfTextEditor/pdfium/BackgroundSampler";
import {
  SPECKLED_MIN_JUNK,
  ocrTextStats,
  textLooksGarbled,
} from "@editor/tools/pdfTextEditor/util/ocrTextQuality";
import {
  isScanRun,
  ocrLayerMisplaced,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { PdfiumAnnotationReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumAnnotationReader";
import { primeFontGlyphMap } from "@editor/tools/pdfTextEditor/charcode/CmapResolver";
import {
  RENDER_MODE_INVISIBLE,
  type Affine,
  type GroupingMode,
  type PageRect,
  type PageRuleSnapshot,
  type RGBA,
} from "@editor/tools/pdfTextEditor/types";
import { readUtf16 } from "@editor/services/pdfiumService";
import { hasRtl } from "@editor/tools/pdfTextEditor/util/bidi";
import { registerEmbeddedFace } from "@editor/tools/pdfTextEditor/util/embeddedFace";
import { noteDocumentFontStyle } from "@editor/tools/pdfTextEditor/util/documentFontStyle";
import {
  SCRATCH,
  scratchPtr,
} from "@editor/tools/pdfTextEditor/util/wasmScratch";
import {
  readObjFill,
  readObjStroke,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumObjectColour";
import {
  ARTIFACT_TAG,
  innermostMcid,
  readTagMarks,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

/** PDFium page-object type constants - mirrors `public/fpdf_edit.h`. */
const FPDF_PAGEOBJ_TEXT = 1;
const FPDF_PAGEOBJ_PATH = 2;
const FPDF_PAGEOBJ_IMAGE = 3;
const FPDF_PAGEOBJ_FORM = 5;

const OPAQUE_BLACK: RGBA = { r: 0, g: 0, b: 0, a: 255 };

// A ruling line is hairline-thin on one axis and long on the other. Anything
// squarer is a box, a shading or a glyph-like drawing.
const RULE_MAX_THICKNESS_PT = 3;
const RULE_MIN_LENGTH_PT = 6;
// fpdf_edit.h path segment types.
const SEG_LINETO = 0;
const SEG_MOVETO = 2;

type OcrVerdict = "kept" | "misread" | "garbled";

// Each page's OCR verdict, read once from its untouched scan; re-reads after an edit reuse it.
const ocrVerdicts = new WeakMap<EditorDocument, Map<number, OcrVerdict>>();

// A clean scan has almost no lone dark pixels; salt-and-pepper noise leaves about one in seven.
const SPECKLED_MIN_SHARE = 0.03;

function readOcrVerdict(doc: EditorDocument, page: Page): OcrVerdict {
  if (ocrLayerMisplaced(doc, page)) return "misread";
  const text = page.runs
    .filter(isScanRun)
    .map((run) => run.text)
    .join(" ");
  const stats = ocrTextStats(text);
  if (textLooksGarbled(stats)) return "garbled";
  const speckled =
    stats.latin &&
    stats.junkShare > SPECKLED_MIN_JUNK &&
    speckShare(doc.module, page) >= SPECKLED_MIN_SHARE;
  return speckled ? "garbled" : "kept";
}

// OCR text that misses its scan is set aside, so the page reads as a scan nobody has OCR'd.
// Text that sits on its scan but reads as nonsense stays, flagged so the user can read it again.
function judgeOcr(doc: EditorDocument, page: Page): void {
  if (!page.runs.some(isScanRun)) return;
  let verdicts = ocrVerdicts.get(doc);
  if (!verdicts) ocrVerdicts.set(doc, (verdicts = new Map()));
  if (!verdicts.has(page.index))
    verdicts.set(page.index, readOcrVerdict(doc, page));
  const verdict = verdicts.get(page.index);
  page.misreadOcr = verdict === "misread";
  page.garbledOcr = verdict === "garbled";
  if (page.misreadOcr) page.setRuns(page.runs.filter((run) => !isScanRun(run)));
}

/** Reads the editable objects out of a PDFium page. */
export class PdfiumTextReader {
  static populate(
    doc: EditorDocument,
    page: Page,
    mode: GroupingMode = "auto",
  ): void {
    if (page.loaded) return;
    doc.claimArtifactMarks(page.index);
    claimFormNodes(doc, page);
    const m = doc.module;
    const pagePtr = page.pagePtr;
    const count = m.FPDFPage_CountObjects(pagePtr);

    const runs: TextRun[] = [];
    const images: ImageObject[] = [];
    const rules: PageRuleSnapshot[] = [];
    const fills: PageRuleSnapshot[] = [];
    const shapes: ShapeObject[] = [];
    const companions = new Map<number, number[]>();

    // ONE text page for the whole walk: FPDFText_LoadPage runs full page text
    // extraction, so opening it per text object made population O.
    const textPagePtr = m.FPDFText_LoadPage(pagePtr);
    try {
      // Recurse into form xobjects: InDesign/Quark wrap content in
      // FPDF_PAGEOBJ_FORM containers and the real text/images only show up.
      walkObjects(
        m,
        pagePtr,
        count,
        runs,
        images,
        rules,
        fills,
        shapes,
        doc,
        page,
        [],
        0,
        IDENTITY,
        textPagePtr,
        companions,
      );

      page.setRuns(runs);
      page.setImages(images);
      page.setRules(rules);
      page.setFills(fills);
      page.setShapes(shapes);
      // Annotation text is drawn by FPDF_ANNOT but lives outside the object
      // tree, so record the boxes to explain why it can't be edited.
      PdfiumAnnotationReader.populate(m, page);
      markHiddenText(runs, [
        ...images.map((image) => image.bounds),
        ...shapes.map((shape) => shape.bounds),
        ...fills,
      ]);
      groupAndMeasure(doc, page, mode, textPagePtr, companions);
    } finally {
      closeTextPage(m, textPagePtr);
    }
    judgeOcr(doc, page);
    page.loaded = true;
  }

  /**
   * Read page-level text objects as `populate` reads a page's, grouping them
   * only with each other. A run is named by the id given its first object
   * in reading order. Each object's own marks become its tags, so none may
   * be inside a form XObject.
   */
  static readRuns(
    doc: EditorDocument,
    page: Page,
    objects: ReadonlyArray<{ ptr: number; id: string }>,
    mode: GroupingMode,
  ): TextRun[] {
    const m = doc.module;
    // Grouping replaces a page's runs, so it works on a scratch page.
    const scratch = new Page({
      index: page.index,
      pagePtr: page.pagePtr,
      width: page.width,
      height: page.height,
      display: page.display,
    });
    const textPagePtr = m.FPDFText_LoadPage(page.pagePtr);
    try {
      scratch.setRuns(
        objects.flatMap(({ ptr, id }) => {
          const run = readTextRun(m, doc, page, ptr, id, IDENTITY, textPagePtr);
          if (!run) return [];
          run.tagMarks = readTagMarks(m, ptr);
          return [run];
        }),
      );
      markHiddenText(scratch.runs, [
        ...page.images.map((image) => image.bounds),
        ...page.shapes.map((shape) => shape.bounds),
        ...page.fills,
      ]);
      groupAndMeasure(doc, scratch, mode, textPagePtr, new Map());
    } finally {
      closeTextPage(m, textPagePtr);
    }
    return scratch.runs;
  }

  // Returns the runs whose captured positions actually moved, so the caller
  // can re-snapshot just those instead of re-rendering every overlay per tick.
  static recapturePositions(doc: EditorDocument, page: Page): Set<TextRun> {
    const m = doc.module;
    if (!page.loaded || page.runs.length === 0) return new Set();
    // No flush: like FPDF_RenderPageBitmap, FPDFText_LoadPage walks the live
    // object list. Regenerating here cost ~1s per keystroke on Firefox and is
    // what save/repopulate do anyway.
    const textPagePtr = m.FPDFText_LoadPage(page.pagePtr);
    if (!textPagePtr) return new Set();
    try {
      const geometry = collectCharGeometry(m, page, textPagePtr);
      return geometry ? captureCharPositions(geometry) : new Set();
    } finally {
      closeTextPage(m, textPagePtr);
    }
  }
}

/**
 * Group the page's one-object runs into lines, and in auto mode paragraphs,
 * then place their glyphs.
 */
function groupAndMeasure(
  doc: EditorDocument,
  page: Page,
  mode: GroupingMode,
  textPagePtr: number,
  companions: ReadonlyMap<number, readonly number[]>,
): void {
  // LineGrouper always runs (merges per-glyph/per-word source objects into
  // one line).
  const blockKey = structureBlockKey(doc, page.index);
  const lines = LineGrouper.apply(
    page,
    blockKey,
    (run) => fontSpaceAdvanceEm(doc.module, run.pdfiumObjPtr),
    {
      // Only a page with right-to-left text is read by glyph, so every other page costs no second walk.
      glyphs: page.runs.some((run) => hasRtl(run.text))
        ? glyphsWithCompanions(doc.module, page, textPagePtr, companions)
        : null,
      companions,
      solidGap: (left, right, baseline, size) =>
        wordsOnSolidFill(
          doc.module,
          page,
          {
            x0: left,
            x1: right,
            bottom: baseline + size * 0.05,
            top: baseline + size * 0.6,
          },
          [{ x: left, right }],
        )[0],
    },
  );
  if (mode === "auto") {
    const faces = new Map<string, string | null>();
    ParagraphGrouper.apply(page, blockKey, lineFontIds(lines), (fontId) => {
      let face = faces.get(fontId);
      if (face === undefined) {
        face = faceNameOf(doc.module, fontId);
        faces.set(fontId, face);
      }
      return face;
    });
  }
  // One walk feeds both: each was reading the same characters with its
  // own WASM round-trips, doubling the cost of every page read.
  const geometry = collectCharGeometry(doc.module, page, textPagePtr);
  if (geometry) {
    inferRunCharSpacing(page, geometry);
    captureCharPositions(geometry);
  }
}

// A glyph cluster drawn by several objects reaches as far as they do: the text page places it by the one object it gives the text to, which can be a vowel mark alone.
function glyphsWithCompanions(
  m: WrappedPdfiumModule,
  page: Page,
  textPagePtr: number,
  companions: ReadonlyMap<number, readonly number[]>,
): PageGlyphs | null {
  const glyphs = readPageGlyphs(m, textPagePtr);
  if (!glyphs) return null;
  for (const run of page.runs) {
    const own = glyphs.byObject.get(run.pdfiumObjPtr);
    const rest = companions.get(run.pdfiumObjPtr);
    if (!rest || own?.length !== 1 || run.containerPtr !== 0) continue;
    for (const ptr of rest) {
      const bounds = readBounds(m, ptr);
      if (!bounds) continue;
      own[0].left = Math.min(own[0].left, bounds.x);
      own[0].right = Math.max(own[0].right, bounds.x + bounds.width);
    }
  }
  return glyphs;
}

function fontSpaceAdvanceEm(
  m: WrappedPdfiumModule,
  objPtr: number,
): number | null {
  const fontPtr = objPtr ? m.FPDFTextObj_GetFont(objPtr) : 0;
  if (!fontPtr) return null;
  const widthPtr = scratchPtr(m, SCRATCH.readerSpaceWidth, 4);
  // Font size 1 makes PDFium report the width in ems.
  if (!m.FPDFFont_GetGlyphWidth(fontPtr, 0x20, 1, widthPtr)) return null;
  return m.pdfium.getValue(widthPtr, "float");
}

/** Every backing PDFium object pointer mapped to its post-grouping run. */
function indexRunsByObjectPtr(runs: TextRun[]): Map<number, TextRun> {
  const map = new Map<number, TextRun>();
  for (const run of runs) {
    for (const ptr of sourceObjectPtrs(run)) if (ptr) map.set(ptr, run);
  }
  return map;
}

// Infer each run's effective character spacing from on-page char geometry: for
// consecutive text-page chars inside one run, `extra = nextOrigin.x - origin.x.
interface CharGeometry {
  cp: number;
  run: TextRun | null;
  /** False when the engine could not give this character a box. */
  ok: boolean;
  left: number;
  right: number;
  bottom: number;
  originX: number;
}

// Read every character's geometry once. Both consumers below need the same
// characters, so doing this twice was pure duplicated WASM traffic.
function collectCharGeometry(
  m: WrappedPdfiumModule,
  page: Page,
  textPagePtr: number,
): CharGeometry[] | null {
  if (page.runs.length === 0) return null;
  const probe = m as unknown as {
    FPDFText_GetLooseCharBox?: (tp: number, i: number, rect: number) => boolean;
    FPDFText_GetCharOrigin?: (
      tp: number,
      i: number,
      x: number,
      y: number,
    ) => boolean;
  };
  if (!probe.FPDFText_GetLooseCharBox) return null;
  const charCount = m.FPDFText_CountChars(textPagePtr);
  if (charCount <= 1) return null;

  const ptrToRun = indexRunsByObjectPtr(page.runs);
  const rectBuf = scratchPtr(m, SCRATCH.readerCharRect, 16);
  const xPtr = scratchPtr(m, SCRATCH.readerCharX, 8);
  const yPtr = scratchPtr(m, SCRATCH.readerCharY, 8);
  const out: CharGeometry[] = [];
  for (let i = 0; i < charCount; i += 1) {
    const cp = drawnCodePoint(m.FPDFText_GetUnicode(textPagePtr, i));
    const objPtr = m.FPDFText_GetTextObject(textPagePtr, i);
    const run = objPtr ? (ptrToRun.get(objPtr) ?? null) : null;
    const boxed = probe.FPDFText_GetLooseCharBox(textPagePtr, i, rectBuf);
    const heap = (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
    const f = new Float32Array(heap.buffer, rectBuf, 4);
    let originX = Number.NaN;
    if (probe.FPDFText_GetCharOrigin?.(textPagePtr, i, xPtr, yPtr)) {
      originX = m.pdfium.getValue(xPtr, "double");
    }
    out.push({
      cp,
      run,
      ok: boxed,
      left: boxed ? f[0] : Number.NaN,
      right: boxed ? f[2] : Number.NaN,
      bottom: boxed ? f[3] : Number.NaN,
      originX,
    });
  }
  return out;
}

function inferRunCharSpacing(page: Page, geometry: CharGeometry[]): void {
  if (page.runs.length === 0) return;
  const samples = new Map<TextRun, number[]>();
  let prev: {
    run: TextRun;
    left: number;
    right: number;
    bottom: number;
  } | null = null;
  for (const g of geometry) {
    const isWs = !g.cp || g.cp <= 0x20 || g.cp === 0xa0;
    if (isWs) {
      // A REAL space glyph (belongs to a text object) ends the pair chain -
      // pairs across it would fold word spacing (Tw) into the estimate.
      if (g.run) prev = null;
      continue;
    }
    if (!g.run || !g.ok) {
      prev = null;
      continue;
    }
    const run = g.run;
    const cur = { run, left: g.left, right: g.right, bottom: g.bottom };
    if (prev && prev.run === run) {
      const advance = prev.right - prev.left;
      const delta = cur.left - prev.left;
      const extra = delta - advance;
      // Same visual line, forward advance only, and NOT a word gap: real
      // letter-spacing stays well under ~0.6em.
      if (
        delta > 0 &&
        advance > 0 &&
        extra < run.fontSize * 0.6 &&
        Math.abs(cur.bottom - prev.bottom) < Math.max(1, run.fontSize * 0.25)
      ) {
        let arr = samples.get(run);
        if (!arr) {
          arr = [];
          samples.set(run, arr);
        }
        arr.push(extra);
      }
    }
    prev = cur;
  }

  for (const [run, extras] of samples) {
    if (extras.length < 2) continue;
    // Upright runs only - the box math above is axis-aligned.
    const scale = Math.hypot(run.matrix.a, run.matrix.b);
    if (!scale || Math.abs(run.matrix.b) / scale > 0.02 || run.matrix.a <= 0) {
      continue;
    }
    const sorted = [...extras].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    // Noise floor: kerning tweaks and float fuzz stay well under 2% of the
    // font size; a real Tc (like a spaced-caps heading) is far above it.
    const noise = Math.max(0.25, run.fontSize * 0.02);
    if (Math.abs(median) < noise) continue;
    // Sanity cap - a broken measurement must not explode the layout.
    if (Math.abs(median) > run.fontSize * 2) continue;
    run.charSpacingPt = median;
  }
}

/** NaN-safe element-wise equality for captured position arrays. */
function samePositions(prev: number[] | null, next: number[]): boolean {
  if (!prev || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

// Text typed into a paragraph, and an edited scan's redrawn words, are new
// objects at the end of the page content, so the engine lists them after
// lines that read later. Content order stays first choice: reading order
// can misjudge lines set close together.
function alignRun(run: TextRun, glyphs: PlacedGlyph[]): Alignment | null {
  if (run.scanEdit?.created.length) {
    return alignToText(run.text, inReadingOrder(glyphs, run.fontSize));
  }
  if (run.text.includes("\n")) {
    return betterAlignment(
      alignToText(run.text, glyphs),
      alignToText(run.text, inReadingOrder(glyphs, run.fontSize)),
    );
  }
  return alignToText(run.text, glyphs);
}

// Record where the engine put every glyph, indexed by code unit of `text`.
// Both units of a surrogate pair share a value; synthesised spaces stay NaN.
function captureCharPositions(geometry: CharGeometry[]): Set<TextRun> {
  const glyphs = new Map<TextRun, PlacedGlyph[]>();
  for (const g of geometry) {
    if (!g.run || !g.cp || !g.ok) continue;
    if (!Number.isFinite(g.originX) || g.right < g.originX) continue;
    let list = glyphs.get(g.run);
    if (!list) {
      list = [];
      glyphs.set(g.run, list);
    }
    // The loose box's right edge is the pen position after the glyph, which
    // is what makes consecutive word boxes tile without drift.
    list.push({ cp: g.cp, x: g.originX, end: g.right, bottom: g.bottom });
  }

  const changed = new Set<TextRun>();
  for (const [run, list] of glyphs) {
    // Upright runs only: an origin's X is the advance direction only when the
    // baseline is horizontal.
    const scale = Math.hypot(run.matrix.a, run.matrix.b);
    if (!scale || Math.abs(run.matrix.b) / scale > 0.02 || run.matrix.a <= 0) {
      continue;
    }
    const aligned = alignRun(run, list);
    if (!aligned) continue;
    // Same positions under a still-current key is a no-op capture; skipping it
    // keeps untouched runs' snapshots stable across the periodic tick.
    if (
      samePositions(run.charStartsX, aligned.starts) &&
      samePositions(run.charEndsX, aligned.ends) &&
      run.charPositionsKey === run.positionsKey()
    ) {
      continue;
    }
    run.charStartsX = aligned.starts;
    run.charEndsX = aligned.ends;
    run.charPositionsKey = run.positionsKey();
    changed.add(run);
  }
  return changed;
}

export interface PlacedGlyph {
  cp: number;
  x: number;
  end: number;
  bottom: number;
}

// Top line first, then left to right; glyph boxes within half a font size share a line.
export function inReadingOrder(
  glyphs: PlacedGlyph[],
  fontSize: number,
): PlacedGlyph[] {
  const tolerance = Math.max(1, fontSize * 0.5);
  const byHeight = [...glyphs].sort((a, b) => b.bottom - a.bottom);
  const lines: PlacedGlyph[][] = [];
  for (const glyph of byHeight) {
    const line = lines[lines.length - 1];
    if (line && line[0].bottom - glyph.bottom <= tolerance) line.push(glyph);
    else lines.push([glyph]);
  }
  return lines.flatMap((line) => line.sort((a, b) => a.x - b.x));
}

type Alignment = { starts: number[]; ends: number[]; placed: number };

function betterAlignment(
  a: Alignment | null,
  b: Alignment | null,
): Alignment | null {
  if (!a || !b) return a ?? b;
  return b.placed > a.placed ? b : a;
}

// Line up the engine's glyph list with the run's text - they are not
// index-for-index, and anything unplaceable is left unknown, not guessed.
function alignToText(text: string, glyphs: PlacedGlyph[]): Alignment | null {
  const starts = new Array<number>(text.length).fill(Number.NaN);
  const ends = new Array<number>(text.length).fill(Number.NaN);
  let g = 0;
  let placed = 0;
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i) ?? 0;
    const units = cp > 0xffff ? 2 : 1;
    if (g < glyphs.length && glyphs[g].cp === cp) {
      for (let u = 0; u < units; u += 1) {
        starts[i + u] = glyphs[g].x;
        ends[i + u] = glyphs[g].end;
      }
      g += 1;
      placed += 1;
    } else if (g < glyphs.length && cp !== 0x20 && cp !== 0x0a) {
      // The text has a character the glyph list does not: look at the next
      // couple of glyphs only, so a long mismatching run stays linear.
      let next = -1;
      for (let at = g + 1; at <= g + 2 && at < glyphs.length; at += 1) {
        if (glyphs[at].cp === cp) {
          next = at;
          break;
        }
      }
      if (next > 0) {
        g = next;
        continue;
      }
    }
    i += units;
  }
  // A capture that placed almost nothing is not worth trusting.
  const visible = [...text].filter((c) => !/\s/.test(c)).length;
  return placed >= Math.max(1, Math.floor(visible * 0.6))
    ? { starts, ends, placed }
    : null;
}

/** Walk a list of PDFium page objects, collecting text and image objects. */
type PdfiumWithForms = WrappedPdfiumModule & {
  FPDFFormObj_CountObjects: (formObj: number) => number;
  FPDFFormObj_GetObject: (formObj: number, index: number) => number;
};

const ACTUAL_TEXT = "ActualText";
const FPDF_OBJECT_UNKNOWN = 0;

/** The innermost mark on the object when it replaces the object's text with an ActualText, else 0. */
function actualTextMark(m: WrappedPdfiumModule, objPtr: number): number {
  const count = m.FPDFPageObj_CountMarks(objPtr);
  if (count <= 0) return 0;
  const mark = m.FPDFPageObj_GetMark(objPtr, count - 1);
  if (!mark) return 0;
  return m.FPDFPageObjMark_GetParamValueType(mark, ACTUAL_TEXT) ===
    FPDF_OBJECT_UNKNOWN
    ? 0
    : mark;
}

/**
 * The text objects inside one ActualText span, as a walk passes them. PDFium
 * gives the span's whole text to one of its objects and none to the others,
 * which would then belong to no run: a letter drawn apart from its vowel mark
 * stays on the page when its line is moved, deleted or redrawn. It gives the
 * text to a second object as well when something else on the line sorts
 * between the two, and read as a run of its own that one would double the
 * span's letters.
 */
class ActualTextSpan {
  private mark = 0;
  private owner = 0;
  private ownerText = "";
  private rest: number[] = [];

  constructor(private readonly companions: Map<number, number[]>) {}

  /**
   * Whether the object repeats the text the span's first run already holds, so
   * it is a companion of that run and not a run itself. `runText` is the text
   * the object reads as a run, or null when it reads as none.
   */
  take(
    objPtr: number,
    mark: number,
    runText: string | null,
    hasNoText: (objPtr: number) => boolean,
  ): boolean {
    if (mark !== this.mark) {
      this.mark = mark;
      this.owner = 0;
      this.ownerText = "";
      this.rest = [];
    }
    if (mark === 0) return false;
    const first = runText !== null && this.owner === 0;
    const repeats =
      runText !== null && !first && runText.trim() === this.ownerText;
    if (first) {
      this.owner = objPtr;
      this.ownerText = runText.trim();
    } else if (repeats || (runText === null && hasNoText(objPtr))) {
      this.rest.push(objPtr);
    }
    if (this.owner && this.rest.length > 0)
      this.companions.set(this.owner, this.rest);
    return repeats;
  }
}

function walkObjects(
  m: WrappedPdfiumModule,
  pagePtr: number,
  count: number,
  runs: TextRun[],
  images: ImageObject[],
  rules: PageRuleSnapshot[],
  fills: PageRuleSnapshot[],
  shapes: ShapeObject[],
  doc: EditorDocument,
  page: Page,
  path: number[],
  depth: number,
  transform: Affine,
  textPagePtr: number,
  companions: Map<number, number[]>,
): void {
  const MAX_DEPTH = 4;
  const formModule = m as PdfiumWithForms;
  // Container pointer for the current depth - either the page (path=[])
  // or the form xobject we're recursing into.
  const containerPtr =
    path.length === 0 ? 0 : getFormContainer(m, pagePtr, path);
  const topLevelContainerPtr =
    path.length === 0 ? 0 : m.FPDFPage_GetObject(pagePtr, path[0]);
  const span = new ActualTextSpan(companions);
  for (let i = 0; i < count; i++) {
    const objPtr =
      path.length === 0
        ? m.FPDFPage_GetObject(pagePtr, i)
        : formModule.FPDFFormObj_GetObject(containerPtr, i);
    if (!objPtr) continue;
    const type = m.FPDFPageObj_GetType(objPtr);
    if (type === FPDF_PAGEOBJ_TEXT) {
      const indexId = [...path, i].join("-");
      const run = readTextRun(
        m,
        doc,
        page,
        objPtr,
        `p${page.index}-t${indexId}`,
        transform,
        textPagePtr,
      );
      const repeatsSpanText = span.take(
        objPtr,
        actualTextMark(m, objPtr),
        run?.text ?? null,
        (ptr) => readTextObjString(m, textPagePtr, ptr) === "",
      );
      if (run && !repeatsSpanText) {
        run.containerPtr = containerPtr;
        run.topLevelContainerPtr = topLevelContainerPtr;
        // A form's MCIDs resolve against its own /StructParents, not the
        // page's, so carrying them onto page-level re-emits would mis-tag.
        if (path.length === 0) run.tagMarks = readTagMarks(m, objPtr);
        runs.push(run);
      }
    } else if (type === FPDF_PAGEOBJ_PATH) {
      const painted = readRules(m, objPtr, transform);
      if (painted.length > 0) rules.push(...painted);
      else {
        const fill = readAreaFill(m, objPtr, transform);
        if (fill) fills.push(fill);
      }
      if (path.length <= 1) {
        // PDFium can save shape removals only in page-level forms.
        const indexId = [...path, i].join("-");
        const shape = readShape(
          m,
          page,
          objPtr,
          indexId,
          transform,
          containerPtr,
          path,
        );
        if (shape) shapes.push(shape);
      }
    } else if (type === FPDF_PAGEOBJ_IMAGE) {
      const indexId = [...path, i].join("-");
      const img = readImage(
        m,
        page,
        objPtr,
        indexId,
        transform,
        containerPtr,
        path,
      );
      if (img) images.push(img);
    } else if (type === FPDF_PAGEOBJ_FORM && depth < MAX_DEPTH) {
      let formCount: number;
      try {
        formCount = formModule.FPDFFormObj_CountObjects(objPtr);
      } catch {
        formCount = 0;
      }
      if (formCount > 0) {
        // Compose the form's own matrix onto the running transform so
        // children's form-local coordinates resolve to page space.
        const childTransform = composeAffine(transform, readMatrix(m, objPtr));
        walkObjects(
          m,
          pagePtr,
          formCount,
          runs,
          images,
          rules,
          fills,
          shapes,
          doc,
          page,
          [...path, i],
          depth + 1,
          childTransform,
          textPagePtr,
          companions,
        );
      }
    }
  }
}

/**
 * Keys a run by the structure block of its own MCID, keeping artifacts and
 * untagged text apart from tagged text and from each other. The structure is
 * read only once a run carries an MCID, so an untagged file pays nothing.
 */
function structureBlockKey(doc: EditorDocument, pageIndex: number): BlockKey {
  let structure: PageStructure | null = null;
  return (run) => {
    const mcid = innermostMcid(run.tagMarks);
    if (mcid !== null) {
      structure ??= doc.structure(pageIndex);
      const block = structure.block(mcid);
      if (block) return `block:${block.key}`;
    }
    const artifact = run.tagMarks.some((tag) => tag.name === ARTIFACT_TAG);
    return artifact ? "artifact" : "untagged";
  };
}

/** Identity affine - the page-level transform. */
const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

// Compose two affines: returns `parent ∘ child` (child applied first, then
// parent).
function composeAffine(parent: Affine, child: Affine): Affine {
  return {
    a: parent.a * child.a + parent.c * child.b,
    b: parent.b * child.a + parent.d * child.b,
    c: parent.a * child.c + parent.c * child.d,
    d: parent.b * child.c + parent.d * child.d,
    e: parent.a * child.e + parent.c * child.f + parent.e,
    f: parent.b * child.e + parent.d * child.f + parent.f,
  };
}

/** Map a point through an affine. */
function applyAffine(
  t: Affine,
  x: number,
  y: number,
): { x: number; y: number } {
  return { x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f };
}

// Transform an axis-aligned rect by an affine and return the new AABB (all four
// corners mapped, then min/max).
function transformRect(t: Affine, r: PageRect): PageRect {
  const c0 = applyAffine(t, r.x, r.y);
  const c1 = applyAffine(t, r.x + r.width, r.y);
  const c2 = applyAffine(t, r.x, r.y + r.height);
  const c3 = applyAffine(t, r.x + r.width, r.y + r.height);
  const xs = [c0.x, c1.x, c2.x, c3.x];
  const ys = [c0.y, c1.y, c2.y, c3.y];
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    x: minX,
    y: minY,
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
  };
}

/** True when the affine is (close to) the identity - skip work if so. */
function isIdentity(t: Affine): boolean {
  return (
    t.a === 1 && t.b === 0 && t.c === 0 && t.d === 1 && t.e === 0 && t.f === 0
  );
}

// Re-walk to the form container at the given index path so the recursive call
// can index its children.
function getFormContainer(
  m: WrappedPdfiumModule,
  pagePtr: number,
  path: number[],
): number {
  return formChain(m, pagePtr, path).at(-1)!;
}

/** The form objects the index path passes through, outermost first. */
function formChain(
  m: WrappedPdfiumModule,
  pagePtr: number,
  path: number[],
): number[] {
  const formModule = m as PdfiumWithForms;
  const chain: number[] = [];
  for (const index of path) {
    const parent = chain.at(-1);
    chain.push(
      parent === undefined
        ? m.FPDFPage_GetObject(pagePtr, index)
        : formModule.FPDFFormObj_GetObject(parent, index),
    );
  }
  return chain;
}

// The ruling lines a path object draws.
//
// A table's grid reaches us in three encodings: one thin filled rect per line
// (the object's own box is the line), one stroked rectangle per cell or row,
// and a single path whose subpaths are every line on the page. Only the first
// is readable from the bounding box, so the axis-aligned edges are walked out
// of the path itself and each is tested on its own.
function readRules(
  m: WrappedPdfiumModule,
  objPtr: number,
  transform: Affine,
): PageRuleSnapshot[] {
  const paint = readPaint(m, objPtr);
  if (!paint) return [];
  const decorate = (rects: PageRect[]): PageRuleSnapshot[] =>
    rects.map((rect) => ({
      ...rect,
      ptr: objPtr,
      thickness: paint.thickness || Math.min(rect.width, rect.height),
      color: paint.color,
    }));
  // Only a STROKED path draws its outline as lines. A filled box is a shape -
  // decomposing it would turn a header's shading into four phantom rules and
  // invite the editor to delete the shading when it takes over the grid.
  if (paint.stroked) {
    const matrix = composeAffine(transform, readMatrix(m, objPtr));
    const edges = ruleEdgesFromPath(m, objPtr, matrix);
    if (edges.length > 0) return decorate(edges);
  }
  const local = readBounds(m, objPtr);
  if (!local) return [];
  const rect = isIdentity(transform) ? local : transformRect(transform, local);
  return isRuleShaped(rect) ? decorate([rect]) : [];
}

// A filled area that is not a line: a row's shading, a cell's highlight. Kept
// so a table the editor takes over can carry its background when it changes
// shape, instead of leaving new cells unpainted.
function readAreaFill(
  m: WrappedPdfiumModule,
  objPtr: number,
  transform: Affine,
): PageRuleSnapshot | null {
  const paint = readPaint(m, objPtr);
  if (!paint || paint.stroked) return null;
  const local = readBounds(m, objPtr);
  if (!local) return null;
  const rect = isIdentity(transform) ? local : transformRect(transform, local);
  if (rect.width < RULE_MIN_LENGTH_PT || rect.height < RULE_MIN_LENGTH_PT) {
    return null;
  }
  return { ...rect, ptr: objPtr, thickness: 0, color: paint.color };
}

interface RulePaint {
  stroked: boolean;
  thickness: number;
  color: RGBA;
}

// What a path paints, or null when it paints nothing (a clip, or a leftover).
function readPaint(m: WrappedPdfiumModule, objPtr: number): RulePaint | null {
  const fillPtr = m.pdfium.wasmExports.malloc(4);
  const strokePtr = m.pdfium.wasmExports.malloc(4);
  let fillMode = 1;
  let stroked = false;
  try {
    if (m.FPDFPath_GetDrawMode(objPtr, fillPtr, strokePtr)) {
      fillMode = m.pdfium.getValue(fillPtr, "i32");
      stroked = m.pdfium.getValue(strokePtr, "i32") !== 0;
    }
  } catch {
    // Older builds without the accessor: assume it paints.
  } finally {
    m.pdfium.wasmExports.free(fillPtr);
    m.pdfium.wasmExports.free(strokePtr);
  }
  if (fillMode === 0 && !stroked) return null;
  const color = stroked ? readObjStroke(m, objPtr) : readObjFill(m, objPtr);
  return {
    stroked,
    thickness: stroked ? readStrokeWidth(m, objPtr) : 0,
    color: color ?? { ...OPAQUE_BLACK },
  };
}

interface StrokeWidthModule {
  FPDFPageObj_GetStrokeWidth?: (obj: number, w: number) => boolean | number;
}

function readStrokeWidth(m: WrappedPdfiumModule, objPtr: number): number {
  const get = (m as unknown as StrokeWidthModule).FPDFPageObj_GetStrokeWidth;
  if (!get) return 0;
  const w = m.pdfium.wasmExports.malloc(4);
  try {
    if (!get(objPtr, w)) return 0;
    const raw = m.pdfium.getValue(w, "float");
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  } finally {
    m.pdfium.wasmExports.free(w);
  }
}

function isRuleShaped(rect: PageRect): boolean {
  return (
    Math.min(rect.width, rect.height) <= RULE_MAX_THICKNESS_PT &&
    Math.max(rect.width, rect.height) >= RULE_MIN_LENGTH_PT
  );
}

// Axis-aligned straight edges of a path, each as a thin rect. Covers a stroked
// rectangle (four edges) and a multi-subpath grid (every line at once).
function ruleEdgesFromPath(
  m: WrappedPdfiumModule,
  objPtr: number,
  matrix: Affine,
): PageRect[] {
  let count: number;
  try {
    count = m.FPDFPath_CountSegments(objPtr);
  } catch {
    return [];
  }
  // A one- or two-point path has no edge a bounding box would not already give.
  if (count < 3) return [];
  const xPtr = m.pdfium.wasmExports.malloc(4);
  const yPtr = m.pdfium.wasmExports.malloc(4);
  const out: PageRect[] = [];
  try {
    let prev: { x: number; y: number } | null = null;
    let subpathStart: { x: number; y: number } | null = null;
    for (let i = 0; i < count; i++) {
      const seg = m.FPDFPath_GetPathSegment(objPtr, i);
      if (!seg) return [];
      if (!m.FPDFPathSegment_GetPoint(seg, xPtr, yPtr)) return [];
      const local = {
        x: m.pdfium.getValue(xPtr, "float"),
        y: m.pdfium.getValue(yPtr, "float"),
      };
      const pt = applyAffine(matrix, local.x, local.y);
      const type = m.FPDFPathSegment_GetType(seg);
      if (type === SEG_MOVETO) {
        subpathStart = pt;
      } else if (type === SEG_LINETO && prev) {
        pushEdge(out, prev, pt);
        // A closed subpath draws its final edge back to where it started.
        if (m.FPDFPathSegment_GetClose(seg) && subpathStart) {
          pushEdge(out, pt, subpathStart);
        }
      }
      prev = pt;
    }
  } catch {
    return [];
  } finally {
    m.pdfium.wasmExports.free(xPtr);
    m.pdfium.wasmExports.free(yPtr);
  }
  return out;
}

function pushEdge(
  out: PageRect[],
  a: { x: number; y: number },
  b: { x: number; y: number },
): void {
  const rect = {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
  if (isRuleShaped(rect)) out.push(rect);
}

function readBounds(m: WrappedPdfiumModule, objPtr: number): PageRect | null {
  const buf = scratchPtr(m, SCRATCH.readerBounds, 16);
  if (!m.FPDFPageObj_GetBounds(objPtr, buf, buf + 4, buf + 8, buf + 12)) {
    return null;
  }
  const left = m.pdfium.getValue(buf, "float");
  const bottom = m.pdfium.getValue(buf + 4, "float");
  const right = m.pdfium.getValue(buf + 8, "float");
  const top = m.pdfium.getValue(buf + 12, "float");
  return {
    x: Math.min(left, right),
    y: Math.min(bottom, top),
    width: Math.abs(right - left),
    height: Math.abs(top - bottom),
  };
}

function readMatrix(m: WrappedPdfiumModule, objPtr: number): Affine {
  // FS_MATRIX: { a, b, c, d, e, f } as floats.
  const buf = scratchPtr(m, SCRATCH.readerMatrix, 6 * 4);
  const ok = m.FPDFPageObj_GetMatrix(objPtr, buf);
  if (!ok) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  return {
    a: m.pdfium.getValue(buf, "float"),
    b: m.pdfium.getValue(buf + 4, "float"),
    c: m.pdfium.getValue(buf + 8, "float"),
    d: m.pdfium.getValue(buf + 12, "float"),
    e: m.pdfium.getValue(buf + 16, "float"),
    f: m.pdfium.getValue(buf + 20, "float"),
  };
}

/** Render modes that actually put stroke ink on the page. */
const STROKING_MODES = new Set([1, 2, 5, 6]);

// OCR text over a scan is edited by redrawing the ink behind it, a picture or
// letters drawn as outlines; invisible text with nothing drawn behind it has no
// ink to redraw and is edited as text.
function markHiddenText(
  runs: readonly TextRun[],
  drawn: readonly PageRect[],
): void {
  for (const run of runs) {
    if (run.renderMode !== RENDER_MODE_INVISIBLE) continue;
    const r = run.bounds;
    run.hiddenText = !drawn.some(
      (b) =>
        b.x < r.x + r.width &&
        b.x + b.width > r.x &&
        b.y < r.y + r.height &&
        b.y + b.height > r.y,
    );
  }
}

// Outline colour and width, or null when the object does not stroke. PDFium
// reports a stroke colour for every text object, so the render mode decides.
function readStroke(
  m: WrappedPdfiumModule,
  objPtr: number,
  renderMode: number,
): { stroke: RGBA | null; strokeWidth: number } {
  if (!STROKING_MODES.has(renderMode)) return { stroke: null, strokeWidth: 0 };
  const stroke = readObjStroke(m, objPtr);
  if (!stroke) return { stroke: null, strokeWidth: 0 };
  return { stroke, strokeWidth: readStrokeWidth(m, objPtr) };
}

// Per text page, so a page is walked once however many objects are read from it; dropped when the page closes.
const objectTextsByPage = new Map<number, Map<number, string> | null>();

function closeTextPage(m: WrappedPdfiumModule, textPagePtr: number): void {
  objectTextsByPage.delete(textPagePtr);
  m.FPDFText_ClosePage(textPagePtr);
}

function readTextObjString(
  m: WrappedPdfiumModule,
  textPagePtr: number,
  objPtr: number,
): string {
  if (!objectTextsByPage.has(textPagePtr))
    objectTextsByPage.set(textPagePtr, readObjectTexts(m, textPagePtr));
  const texts = objectTextsByPage.get(textPagePtr);
  if (texts) return drawnText(texts.get(objPtr) ?? "");
  // First call returns size in bytes for the UTF-16 buffer (including NUL).
  const len = m.FPDFTextObj_GetText(objPtr, textPagePtr, 0, 0);
  if (len <= 2) return "";
  const buf = scratchPtr(m, SCRATCH.readerReadTextA, len);
  m.FPDFTextObj_GetText(objPtr, textPagePtr, buf, len);
  return drawnText(readUtf16(m, buf, len));
}

/** 6-letter "ABCDEF+" subset tag PDFium prefixes onto subset font names. */
const SUBSET_TAG_RE = /^[A-Z]{6}\+/;

/**
 * Read a UTF-8 font name via an FPDFFont_Get*Name accessor (null if empty).
 * `strict` also gives null for bytes that are not UTF-8, such as a name
 * written in GBK, which otherwise decode to unrelated characters.
 */
function readFontNameVia(
  m: WrappedPdfiumModule,
  fontPtr: number,
  getName: (font: number, buf: number, len: number) => number,
  strict = false,
): string | null {
  const len = getName(fontPtr, 0, 0);
  if (len <= 1) return null;
  const buf = scratchPtr(m, SCRATCH.readerReadTextB, len);
  getName(fontPtr, buf, len);
  if (!strict) return m.pdfium.UTF8ToString(buf);
  const { HEAPU8 } = m.pdfium as typeof m.pdfium & { HEAPU8: Uint8Array };
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      HEAPU8.slice(buf, buf + len - 1),
    );
  } catch {
    return null;
  }
}

/** The face's /BaseFont without its subset tag ("Georgia-Bold"), or null when the font has none. */
function faceNameOf(m: WrappedPdfiumModule, fontId: string): string | null {
  const ptr = Number(/^pdf:(\d+)/.exec(fontId)?.[1]);
  if (!ptr) return null;
  const name = readFontNameVia(m, ptr, m.FPDFFont_GetBaseFontName);
  if (name == null) return null;
  return SUBSET_TAG_RE.test(name) ? name.slice(7) : name;
}

function readFontFamily(
  m: WrappedPdfiumModule,
  fontPtr: number,
): { family: string; subset: boolean } {
  if (!fontPtr) return { family: "Unknown", subset: false };
  const familyRaw = readFontNameVia(m, fontPtr, m.FPDFFont_GetFamilyName);
  // Some PDFs carry the 6-letter subset tag only on /BaseFont, not the embedded
  // name table.
  const baseRaw = readFontNameVia(m, fontPtr, m.FPDFFont_GetBaseFontName);
  // Plenty of embedded fonts expose no name-table family at all. /BaseFont
  // still names the face, and that name is what decides the fallback's
  // serif/sans class - calling it "Unknown" silently substituted Helvetica
  // into serif documents. A font the PDF does not embed is drawn by a PDFium
  // stand-in, whose family ("Chrom Fixed OTF") is not the font the PDF names.
  const namedOnly =
    m.FPDFFont_GetIsEmbedded(fontPtr) === 1
      ? null
      : readFontNameVia(m, fontPtr, m.FPDFFont_GetBaseFontName, true);
  const nameRaw = namedOnly ?? familyRaw ?? baseRaw;
  if (nameRaw == null) return { family: "Unknown", subset: false };
  const tagged = SUBSET_TAG_RE.test(nameRaw);
  const family = tagged ? nameRaw.slice(7) : nameRaw;
  if (tagged) return { family, subset: true };
  return { family, subset: baseRaw != null && SUBSET_TAG_RE.test(baseRaw) };
}

/** PDF font flag ForceBold (ISO 32000-1 table 123). */
const FORCE_BOLD = 1 << 18;
const BOLD_WEIGHT = 600;
/** A weight in a style suffix ("Arial-BoldMT", "Lato-Black"), not a family that starts with one ("Blackadder"). */
const HEAVY_NAME = /[-, _](?:semi|demi|extra|ultra)?(?:bold|black|heavy)/i;

/**
 * Whether a document font draws bold: by its weight, its ForceBold flag, or a
 * name such as "Helvetica-Bold", since a standard font the file does not
 * embed carries no weight and its family name drops the style.
 */
function isBoldFont(m: WrappedPdfiumModule, fontPtr: number): boolean {
  if (!fontPtr) return false;
  if (m.FPDFFont_GetWeight(fontPtr) >= BOLD_WEIGHT) return true;
  if (m.FPDFFont_GetFlags(fontPtr) & FORCE_BOLD) return true;
  const name = readFontNameVia(m, fontPtr, m.FPDFFont_GetBaseFontName);
  return name !== null && HEAVY_NAME.test(name);
}

/**
 * Whether a run draws in a bold face throughout, every text object it was
 * grouped from included: a paragraph opening on a bold label is not bold.
 * Each font's weight is read once per returned function.
 */
export function boldRuns(m: WrappedPdfiumModule): (run: TextRun) => boolean {
  const byFont = new Map<number, boolean>();
  const boldObject = (ptr: number): boolean => {
    const font = m.FPDFTextObj_GetFont(ptr);
    if (!byFont.has(font)) byFont.set(font, isBoldFont(m, font));
    return byFont.get(font)!;
  };
  return (run) => {
    const drawn = collectMemberPtrs(run).filter((ptr) => ptr !== 0);
    return drawn.length > 0 && drawn.every(boldObject);
  };
}

function readTextRun(
  m: WrappedPdfiumModule,
  _doc: EditorDocument,
  page: Page,
  objPtr: number,
  id: string,
  transform: Affine,
  textPagePtr: number,
): TextRun | null {
  {
    const text = readTextObjString(m, textPagePtr, objPtr);
    if (!text || text.length === 0) return null;
    // Whitespace-only objects (positional space glyphs) would surface as
    // invisible, selectable, editable ghost runs - skip them.
    if (text.trim().length === 0) return null;

    const localBounds = readBounds(m, objPtr);
    if (!localBounds) return null;
    const localMatrix = readMatrix(m, objPtr);
    const fill = readObjFill(m, objPtr) ?? { ...OPAQUE_BLACK };

    // Lift form-local coordinates into page space. For page-level text
    // `transform` is identity and these are no-ops.
    const ident = isIdentity(transform);
    const bounds = ident ? localBounds : transformRect(transform, localBounds);
    const matrix = ident ? localMatrix : composeAffine(transform, localMatrix);

    const sizePtr = scratchPtr(m, SCRATCH.readerSize, 4);
    let rawFontSize = 12;
    if (m.FPDFTextObj_GetFontSize(objPtr, sizePtr)) {
      rawFontSize = m.pdfium.getValue(sizePtr, "float");
    }
    // The on-page visible font size is `rawFontSize * |matrix scale|`.
    const matrixScale =
      Math.sqrt(matrix.a * matrix.a + matrix.b * matrix.b) || 1;
    const fontSize = rawFontSize * matrixScale;

    const fontPtr = m.FPDFTextObj_GetFont(objPtr);
    const { family, subset } = readFontFamily(m, fontPtr);
    // Prime this font's glyph cmap here, in the loader's SERIALIZED text-read
    // phase (before the page rasterizes).
    if (fontPtr) primeFontGlyphMap(fontPtr, m);
    // Make the same face available to the overlay as a CSS FontFace.
    if (fontPtr) registerEmbeddedFace(m, fontPtr);
    noteDocumentFontStyle(m, fontPtr, family);
    // Treat the PDFium font handle pointer as a unique id within the doc.
    const fontId = fontPtr ? `pdf:${fontPtr}` : `pdf:unknown-${id}`;

    // Text render mode (PDF Tr): 0 fill (default), 1/2 stroke variants, 3
    // invisible (OCR text layers over scans), 4-7 clipping variants.
    let renderMode = 0;
    const rm = (
      m as unknown as {
        FPDFTextObj_GetTextRenderMode?: (obj: number) => number;
      }
    ).FPDFTextObj_GetTextRenderMode;
    if (rm) {
      try {
        const v = rm(objPtr);
        if (Number.isInteger(v) && v >= 0 && v <= 7) renderMode = v;
      } catch {
        /* keep default */
      }
    }

    const { stroke, strokeWidth } = readStroke(m, objPtr, renderMode);

    return new TextRun({
      id,
      pageIndex: page.index,
      pdfiumObjPtr: objPtr,
      bounds,
      matrix,
      text,
      fontId: `${fontId}:${family}`,
      fontSize,
      fill,
      fontSubset: subset,
      renderMode,
      stroke: stroke ?? undefined,
      strokeWidth,
    });
  }
}

/**
 * Fraction of the page a shape may cover and still be offered for selection.
 * Larger ones are page backgrounds: selectable, they would swallow every click
 * and every drag-select on the page.
 */
const MAX_SHAPE_PAGE_COVERAGE = 0.9;

function readShape(
  m: WrappedPdfiumModule,
  page: Page,
  objPtr: number,
  index: number | string,
  transform: Affine,
  containerPtr: number,
  formPath: number[],
): ShapeObject | null {
  if (!isPainted(m, objPtr)) return null;
  const localBounds = readBounds(m, objPtr);
  if (!localBounds) return null;
  const bounds = isIdentity(transform)
    ? localBounds
    : transformRect(transform, localBounds);
  const pageArea = page.width * page.height;
  if (bounds.width * bounds.height >= pageArea * MAX_SHAPE_PAGE_COVERAGE) {
    return null;
  }
  const tags = contentTags(m, page.pagePtr, formPath, objPtr);
  return new ShapeObject({
    id: `p${page.index}-s${index}`,
    pageIndex: page.index,
    pdfiumObjPtr: objPtr,
    containerPtr,
    bounds,
    mcid: tags.mcid ?? undefined,
    artifact: tags.artifact || undefined,
  });
}

/** True when a path fills or strokes with any opacity; clip-only paths draw nothing. */
function isPainted(m: WrappedPdfiumModule, objPtr: number): boolean {
  const buf = scratchPtr(m, SCRATCH.shapeDrawMode, 8);
  if (!m.FPDFPath_GetDrawMode(objPtr, buf, buf + 4)) return false;
  const fills = m.pdfium.getValue(buf, "i32") !== 0;
  const strokes = m.pdfium.getValue(buf + 4, "i32") !== 0;
  return (
    (fills && (readObjFill(m, objPtr) ?? OPAQUE_BLACK).a > 0) ||
    (strokes && (readObjStroke(m, objPtr)?.a ?? 0) > 0)
  );
}

function readImage(
  m: WrappedPdfiumModule,
  page: Page,
  objPtr: number,
  index: number | string,
  transform: Affine,
  containerPtr: number,
  formPath: number[],
): ImageObject | null {
  const localBounds = readBounds(m, objPtr);
  if (!localBounds) return null;
  const localMatrix = readMatrix(m, objPtr);
  const ident = isIdentity(transform);
  const tags = contentTags(m, page.pagePtr, formPath, objPtr);
  return new ImageObject({
    id: `p${page.index}-i${index}`,
    pageIndex: page.index,
    pdfiumObjPtr: objPtr,
    bounds: ident ? localBounds : transformRect(transform, localBounds),
    matrix: ident ? localMatrix : composeAffine(transform, localMatrix),
    containerPtr,
    mcid: tags.mcid ?? undefined,
    artifact: tags.artifact || undefined,
    clip: readImageClip(m, page.pagePtr, objPtr, containerPtr) ?? undefined,
  });
}

/**
 * An image's or shape's tags as the page's structure tree sees them. PDFium gives an
 * object in a form XObject only the marks in the form's content, whose MCIDs
 * resolve against the form's own /StructParents, so the page's MCID is the
 * one on the outermost form. An /Artifact at any level still makes the image
 * one (ISO 32000-1 14.8.2.2).
 */
function contentTags(
  m: WrappedPdfiumModule,
  pagePtr: number,
  formPath: number[],
  objPtr: number,
): { mcid: number | null; artifact: boolean } {
  const [onPage, ...inForms] = [...formChain(m, pagePtr, formPath), objPtr].map(
    (ptr) => readTagMarks(m, ptr),
  );
  const formOwnsContent = inForms.flat().some((t) => t.mcid !== null);
  return {
    mcid: formOwnsContent ? null : innermostMcid(onPage),
    artifact: [onPage, ...inForms].flat().some((t) => t.name === ARTIFACT_TAG),
  };
}
