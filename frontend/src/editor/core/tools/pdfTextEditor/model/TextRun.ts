import {
  type AlignFrame,
  type TextAlign,
} from "@editor/tools/pdfTextEditor/commands/paragraphFormat";
import {
  listKindOf,
  mayBeList,
} from "@editor/tools/pdfTextEditor/util/listText";
import { softStartsOf } from "@editor/tools/pdfTextEditor/pdfium/lineBreaks";
import type { ScanEditState } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { furnitureOf } from "@editor/tools/pdfTextEditor/model/artifactKind";
import { drawsSubstitutes } from "@editor/tools/pdfTextEditor/util/substitutedGlyphs";
import {
  ARTIFACT_TAG,
  innermostMcid,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import {
  RENDER_MODE_INVISIBLE,
  type Affine,
  type PageRect,
  type RGBA,
  type TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";

/** One line's worth of sub-run data inside a paragraph. */
export interface ParagraphLineSlot {
  startChar: number;
  endChar: number;
  baselineY: number;
  matrixE: number;
  containerPtr: number;
  fontId: string;
  fontSize: number;
  fontSubset: boolean;
  mergedFromPtrs: number[];
  mergedFromTexts: string[];
  mergedFromBounds: Array<{ x: number; right: number }>;
  /** Char-start positions RELATIVE to the line's text (0..lineText.length). */
  mergedFromCharStarts: number[];
}

/** Deep-clone a slot so the copy shares NO nested arrays with the source. */
export function cloneParagraphLineSlot(
  s: ParagraphLineSlot,
): ParagraphLineSlot {
  return {
    ...s,
    mergedFromPtrs: [...s.mergedFromPtrs],
    mergedFromTexts: [...s.mergedFromTexts],
    mergedFromBounds: s.mergedFromBounds.map((b) => ({ ...b })),
    mergedFromCharStarts: [...s.mergedFromCharStarts],
  };
}

/** Every PDFium object the run is drawn from: the run's own array, not a copy, and it may hold a 0 pointer. */
export function sourceObjectPtrs(run: TextRun): number[] {
  if (run.paragraphLeafPtrs.length > 0) return run.paragraphLeafPtrs;
  if (run.mergedFromPtrs.length > 0) return run.mergedFromPtrs;
  return [run.pdfiumObjPtr];
}

/** One PDF text object. */
export class TextRun {
  readonly id: string;
  readonly pageIndex: number;
  /** PDFium object pointer (page-relative). Zero means "newly created, not yet inserted". */
  pdfiumObjPtr: number;
  bounds: PageRect;
  matrix: Affine;
  text: string;
  fontId: string;
  fontSize: number;
  fill: RGBA;
  fontSubset: boolean;
  // PDF text render mode (Tr): 0 fill, 1/2 stroke variants, 3 invisible (OCR
  // layers over scans), 4-7 clipping.
  renderMode: number;
  hiddenText: boolean;
  // Glyph outline (PDF stroke state), carried even when the render mode hides
  // it, so a re-emit cannot silently drop an outlined heading's outline.
  stroke: RGBA | null;
  strokeWidth: number;
  // Engine pen origins/ends per code unit of `text`, raw page points. Valid
  // only while `charPositionsText` still equals `text`, so edits invalidate.
  charStartsX: number[] | null;
  charEndsX: number[] | null;
  charPositionsKey: string | null;
  /** Effective extra advance per glyph in PDF points. */
  charSpacingPt: number;
  /** True when the run has uncommitted mutation. */
  dirty: boolean;
  // If the LineGrouper merged multiple PDFium objects into this run, the
  // original object pointers (in left-to-right order).
  mergedFromPtrs: number[];
  /** Per-sub-run text (parallel to `mergedFromPtrs`). */
  mergedFromTexts: string[];
  /** Per-sub-run bounds (parallel to `mergedFromPtrs`). */
  mergedFromBounds: Array<{ x: number; right: number }>;
  // Per-sub-run starting position in `run.text` (parallel to `mergedFromPtrs`).
  mergedFromCharStarts: number[];
  // If this run was extracted from inside a form xobject, the PDFium pointer of
  // the immediate parent form.
  containerPtr: number;
  /** If the run was extracted from a form xobject. */
  topLevelContainerPtr: number;
  // Structure tags every object that re-emits this run's text must carry, or
  // the structure tree is left pointing at content that no longer exists.
  tagMarks: readonly TagMark[];
  // When ParagraphGrouper merged multiple line groups into this run, the
  // average vertical distance between consecutive baselines (in PDF points).
  paragraphLineHeight: number;
  /** PDFium pointers for each constituent line, top-down. */
  paragraphMemberPtrs: number[];
  /** Form-xobject containers (parallel array) for each member. */
  paragraphMemberContainers: number[];
  /** Baseline f-values for each member, top-down. */
  paragraphMemberFs: number[];
  // Every leaf PDFium pointer that backs this paragraph - includes each line's
  // own `mergedFromPtrs` flattened.
  paragraphLeafPtrs: number[];
  /** Parallel form-xobject containers for every leaf ptr. */
  paragraphLeafContainers: number[];
  // Pointer to the LATEST background cover-rect emitted on the page for this
  // run.
  coverRectPtr: number;
  /** The document font this run had before a family change, so it can be restored; null if unchanged. */
  documentFont: { fontId: string; subset: boolean } | null;
  /** Word-level edit state once an invisible OCR run over a scan is edited. */
  scanEdit: ScanEditState | null;
  /** Per-line sub-run snapshots for paragraph-aware partial edits. */
  paragraphLineSlots: ParagraphLineSlot[];
  // Which visual lines start at a soft break: one a wrap put there, or one the
  // document's producer wrapped at its margin, rather than a line the author or
  // user ended. run.text spells both as a newline - it has to, or the line
  // count the painter and the box height read disagrees with the ink on the
  // page - so the difference lives here. Without it a reflow re-reads soft
  // breaks as forced ones and widening the box can never rejoin them.
  paragraphSoftStarts: boolean[];
  /** The text `paragraphSoftStarts` was indexed for; read them through `softStartsOf`, which maps them onto edits since. */
  paragraphSoftStartsText: string;
  // Session-only lock: when true the run is skipped by all hit-tests (mouse,
  // marquee, Ctrl+A) and edit gestures are no-ops.
  locked: boolean;
  /**
   * True when the reader could not tell the reading order this line was drawn
   * from: redrawing it from `text` would move its numbers and words, so an
   * edit of the text is refused.
   */
  readingOrderUnsure: boolean;
  /**
   * Width the user resized the box to, in PDF points, or null to follow the
   * ink. Kept apart from `bounds`, which a reflow sets to the glyphs' extent:
   * text rarely fills its box, so the box would shrink back to the ink.
   */
  wrapWidthPt: number | null;
  placeholderText: string | null;
  align: TextAlign | null;
  alignFrame: AlignFrame | null;
  underline: boolean;
  listIndent: number;

  /** True when an edit of the text would be refused; invisible OCR text is redrawn from its scan, not from its reading order. */
  get textReadOnly(): boolean {
    return (
      this.readingOrderUnsure &&
      (this.renderMode !== RENDER_MODE_INVISIBLE || this.hiddenText)
    );
  }

  constructor(
    init: TextRunSnapshot & {
      pdfiumObjPtr: number;
      containerPtr?: number;
      topLevelContainerPtr?: number;
    },
  ) {
    this.id = init.id;
    this.pageIndex = init.pageIndex;
    this.pdfiumObjPtr = init.pdfiumObjPtr;
    this.bounds = init.bounds;
    this.matrix = init.matrix;
    this.text = init.text;
    this.fontId = init.fontId;
    this.fontSize = init.fontSize;
    this.fill = init.fill;
    this.fontSubset = init.fontSubset;
    this.renderMode = init.renderMode ?? 0;
    this.hiddenText = init.hiddenText ?? false;
    this.stroke = init.stroke ?? null;
    this.strokeWidth = init.strokeWidth ?? 0;
    this.charStartsX = null;
    this.charEndsX = null;
    this.charPositionsKey = null;
    this.charSpacingPt = 0;
    this.dirty = false;
    this.mergedFromPtrs = [];
    this.mergedFromTexts = [];
    this.mergedFromBounds = [];
    this.mergedFromCharStarts = [];
    this.containerPtr = init.containerPtr ?? 0;
    this.topLevelContainerPtr = init.topLevelContainerPtr ?? 0;
    this.tagMarks = [];
    this.paragraphLineHeight = 0;
    this.paragraphMemberPtrs = [];
    this.paragraphMemberContainers = [];
    this.paragraphMemberFs = [];
    this.paragraphLeafPtrs = [];
    this.paragraphLeafContainers = [];
    this.paragraphLineSlots = [];
    this.paragraphSoftStarts = [];
    this.paragraphSoftStartsText = init.text;
    this.coverRectPtr = 0;
    this.scanEdit = null;
    this.documentFont = null;
    this.locked = init.locked ?? false;
    this.readingOrderUnsure = false;
    this.wrapWidthPt = init.wrapWidthPt ?? null;
    this.placeholderText = null;
    this.align = null;
    this.alignFrame = null;
    this.underline = false;
    this.listIndent = 0;
  }

  // Captured pen positions are only valid for the text AND face they were
  // measured from; a size or family change moves every glyph.
  positionsKey(): string {
    return `${this.text}\u0000${this.fontId}\u0000${this.fontSize}`;
  }

  private positionsCurrent(): boolean {
    return this.charPositionsKey === this.positionsKey();
  }

  // Display/serialization projection only.
  snapshot(): TextRunSnapshot {
    return {
      id: this.id,
      pageIndex: this.pageIndex,
      bounds: { ...this.bounds },
      matrix: { ...this.matrix },
      text: this.text,
      fontId: this.fontId,
      fontSize: this.fontSize,
      fill: { ...this.fill },
      fontSubset: this.fontSubset,
      scanFamily:
        this.scanEdit?.override.style?.family ??
        this.scanEdit?.override.family ??
        this.scanEdit?.block?.style.family,
      documentFontId: this.documentFont?.fontId,
      renderMode: this.renderMode || undefined,
      hiddenText: this.hiddenText || undefined,
      stroke: this.stroke ? { ...this.stroke } : undefined,
      strokeWidth: this.strokeWidth || undefined,
      charStartsX: this.positionsCurrent()
        ? (this.charStartsX ?? undefined)
        : undefined,
      charEndsX: this.positionsCurrent()
        ? (this.charEndsX ?? undefined)
        : undefined,
      charSpacingPt: this.charSpacingPt || undefined,
      paragraphLineHeight: this.paragraphLineHeight,
      paragraphLineCount: this.paragraphMemberPtrs.length || undefined,
      paragraphSlotCount: this.paragraphLineSlots.length || undefined,
      paragraphBaselines: this.lineBaselines(),
      paragraphLineLefts: this.lineLefts(),
      paragraphLineRights: this.lineRights(),
      locked: this.locked || undefined,
      placeholder:
        (this.placeholderText !== null && this.text === this.placeholderText) ||
        undefined,
      textReadOnly: this.textReadOnly || undefined,
      align: this.align ?? undefined,
      underline: this.underline || undefined,
      listKind: mayBeList(this.text)
        ? (listKindOf(this.text, softStartsOf(this)) ?? undefined)
        : undefined,
      wrapWidthPt: this.wrapWidthPt ?? undefined,
      mcid: innermostMcid(this.tagMarks) ?? undefined,
      artifact: artifactMark(this.tagMarks) !== undefined || undefined,
      furniture:
        furnitureOf(artifactMark(this.tagMarks)?.artifact) ?? undefined,
      inForm: this.containerPtr !== 0 || undefined,
      substitutedGlyphs: drawsSubstitutes(this.drawnPtrs()),
    };
  }

  private *drawnPtrs(): Generator<number> {
    yield this.pdfiumObjPtr;
    yield* this.mergedFromPtrs;
    yield* this.paragraphMemberPtrs;
    yield* this.paragraphLeafPtrs;
    for (const slot of this.paragraphLineSlots) yield* slot.mergedFromPtrs;
  }

  private lineBaselines(): number[] | undefined {
    if (this.paragraphLineSlots.length > 0) {
      return this.paragraphLineSlots.map((s) => s.baselineY);
    }
    return this.paragraphMemberFs.length > 0
      ? [...this.paragraphMemberFs]
      : undefined;
  }

  private lineLefts(): number[] | undefined {
    return this.paragraphLineSlots.length > 0
      ? this.paragraphLineSlots.map((s) => s.matrixE)
      : undefined;
  }

  private lineRights(): number[] | undefined {
    const slots = this.paragraphLineSlots;
    if (
      slots.length === 0 ||
      slots.some((s) => s.mergedFromBounds.length === 0)
    )
      return undefined;
    return slots.map((s) =>
      Math.max(...s.mergedFromBounds.map((b) => b.right)),
    );
  }
}

/** The innermost artifact mark: the one that says what the content is. */
function artifactMark(tags: readonly TagMark[]): TagMark | undefined {
  return tags.filter((tag) => tag.name === ARTIFACT_TAG).at(-1);
}
