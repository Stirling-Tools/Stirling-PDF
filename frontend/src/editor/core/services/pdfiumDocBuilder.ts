/**
 * pdfiumDocBuilder — High-level PDF document builder powered by PDFium WASM, with an API surface
 * shaped after pdf-lib's (drawText, drawRectangle, drawLine, drawImage, font metrics).
 *
 * Used by the generated reports. Text arrives already laid out as glyphs by a {@link PdfiumFont},
 * so any script draws correctly; the builder embeds each face once, cut to the glyphs the document
 * drew. Page drawing is recorded and replayed on save, because a subset can only be cut once
 * every page is known.
 *
 * The glyph path is marked for deletion once the app is on Embed PDF V3, which shapes, embeds and
 * subsets fonts itself: EmbeddableFace, PlacedGlyph, TextLayout, ShapingFont, the shaped branch of
 * drawText, emitGlyph, pdfTextString, _noteGlyphs, FaceUse and the font embedding in save(). It goes
 * with services/reportPdf/harfbuzz.ts and reportFonts.ts.
 */
import {
  getPdfiumModule,
  saveRawDocument,
} from "@editor/services/pdfiumService";
import { embedBitmapImageOnPage } from "@editor/utils/pdfiumBitmapUtils";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";

export interface PdfiumColor {
  _r: number;
  _g: number;
  _b: number;
}

/**
 * Create an RGB color (each component 0–1). Drop-in replacement for pdf-lib's `rgb()`.
 */
export function rgb(r: number, g: number, b: number): PdfiumColor {
  return { _r: r, _g: g, _b: b };
}

function colorToRGBA(c: PdfiumColor): [number, number, number, number] {
  return [
    Math.round(c._r * 255),
    Math.round(c._g * 255),
    Math.round(c._b * 255),
    255,
  ];
}

/** "rtl" and "ltr" fix a line's base direction; "auto" takes it from its first strong character. */
export type TextDirection = "ltr" | "rtl" | "auto";

// Marked for deletion on Embed PDF V3, down to ShapingFont: see the file header.

/** A font face the document embeds once, cut to the glyphs drawn from it. */
export interface EmbeddableFace {
  readonly key: string;
  /**
   * The face's bytes holding at least `glyphIds` under their own ids, and mapping `codePoints` to
   * their glyphs so text can be copied out of them.
   */
  subset(
    glyphIds: ReadonlySet<number>,
    codePoints: ReadonlySet<number>,
  ): Uint8Array;
}

/** One glyph of a laid-out line, in PDF points from the line's left end on its baseline. */
export interface PlacedGlyph {
  face: EmbeddableFace;
  glyphId: number;
  x: number;
  y: number;
  /** The character this glyph is the font's own glyph for, when it is one. */
  codePoint?: number;
  /**
   * The text this glyph stands for when it is not one character's own glyph (a ligature, a
   * joined form, a reordered vowel). Empty on the cluster's other glyphs, so it is read once.
   */
  actualText?: string;
  /** Emboldened by outlining, for a face with no bold of its own. */
  syntheticBold: boolean;
}

export interface TextLayout {
  width: number;
  /** Left to right, in drawing order. */
  glyphs: PlacedGlyph[];
}

/** Lays text out as glyphs. Widths are in PDF points. */
export interface ShapingFont {
  widthOfTextAtSize(text: string, size: number): number;
  heightAtSize(size: number): number;
  layout(text: string, size: number, direction: TextDirection): TextLayout;
}

// WinAnsiEncoding (ISO 32000-1 Annex D): Latin-1 plus the typographic punctuation in 0x80-0x9F.
const WIN_ANSI = /^[\n\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/u;

/**
 * A standard-14 font, drawn by name without embedding. It has no shaper and covers WinAnsi only:
 * measuring or drawing any other character throws, rather than printing it as a wrong glyph.
 */
export class StandardFont {
  readonly name: string;
  private readonly cssFont: string;
  private ctx:
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null = null;

  constructor(name: "Helvetica" | "Helvetica-Bold") {
    this.name = name;
    this.cssFont = `${name === "Helvetica-Bold" ? "bold " : ""}1px Helvetica, Arial, sans-serif`;
  }

  static assertDrawable(text: string): void {
    if (!WIN_ANSI.test(text)) {
      throw new Error(
        "The report text needs the HarfBuzz shaper and Noto fonts, which could not be loaded",
      );
    }
  }

  widthOfTextAtSize(text: string, size: number): number {
    StandardFont.assertDrawable(text);
    const ctx = this.context();
    ctx.font = this.cssFont;
    return ctx.measureText(text).width * size;
  }

  heightAtSize(size: number): number {
    return size * 1.2;
  }

  private context() {
    this.ctx ??=
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(1, 1).getContext("2d")
        : document.createElement("canvas").getContext("2d");
    if (!this.ctx) throw new Error("No 2D canvas to measure text with");
    return this.ctx;
  }
}

export type PdfiumFont = ShapingFont | StandardFont;

export class PdfiumImage {
  readonly width: number;
  readonly height: number;
  /** Raw RGBA pixel data */
  readonly _rgba: Uint8Array;

  constructor(rgba: Uint8Array, width: number, height: number) {
    this._rgba = rgba;
    this.width = width;
    this.height = height;
  }

  /** Returns scaled dimensions (matches pdf-lib's `PDFImage.scale()`). */
  scale(factor: number): { width: number; height: number } {
    return { width: this.width * factor, height: this.height * factor };
  }

  /** Scale to fit within maxWidth × maxHeight preserving aspect ratio (matches pdf-lib's `PDFImage.scaleToFit()`). */
  scaleToFit(
    maxWidth: number,
    maxHeight: number,
  ): { width: number; height: number } {
    const ratio = Math.min(maxWidth / this.width, maxHeight / this.height, 1);
    return { width: this.width * ratio, height: this.height * ratio };
  }
}

export interface DrawTextOptions {
  /** The left end of the text, before a right-to-left page mirrors it. */
  x: number;
  y: number;
  size: number;
  font: PdfiumFont;
  color?: PdfiumColor;
  /** Base direction for bidi; defaults to the document's. "ltr" keeps "/13" from reading "13/" on an RTL page. */
  direction?: TextDirection;
}

export interface DrawRectangleOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  color?: PdfiumColor;
  borderColor?: PdfiumColor;
  borderWidth?: number;
  opacity?: number;
}

export interface DrawImageOptions {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrawLineOptions {
  start: { x: number; y: number };
  end: { x: number; y: number };
  thickness?: number;
  color?: PdfiumColor;
}

interface HeapModule {
  HEAPU8: Uint8Array;
}

const heap = (m: WrappedPdfiumModule) =>
  (m.pdfium as typeof m.pdfium & HeapModule).HEAPU8;

/** Copies `bytes` into PDFium's memory; the caller frees the pointer. */
function copyToHeap(m: WrappedPdfiumModule, bytes: Uint8Array): number {
  const ptr = m.pdfium.wasmExports.malloc(Math.max(bytes.length, 1));
  heap(m).set(bytes, ptr);
  return ptr;
}

const FPDF_FONT_TRUETYPE = 2;
const FPDF_TEXTRENDERMODE_FILL_STROKE = 2;
// Outline width for synthetic bold, as a fraction of the font size.
const SYNTHETIC_BOLD_STROKE = 0.03;

/** NUL-terminated UTF-16LE: PDFium's FPDF_WIDESTRING. */
function wideString(text: string): Uint8Array {
  const bytes = new Uint8Array((text.length + 1) * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++) {
    view.setUint16(i * 2, text.charCodeAt(i), true);
  }
  return bytes;
}

/** UTF-16BE with a byte-order mark: the PDF text string encoding for any script. */
function pdfTextString(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xfe;
  bytes[1] = 0xff;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    bytes[2 + i * 2] = unit >> 8;
    bytes[3 + i * 2] = unit & 0xff;
  }
  return bytes;
}

type PageOp = (fonts: ReadonlyMap<EmbeddableFace, number>) => void;

export class PdfiumPage {
  readonly _m: WrappedPdfiumModule;
  readonly _docPtr: number;
  readonly _pagePtr: number;
  readonly width: number;
  readonly height: number;
  private readonly doc: PdfiumDocument;
  private readonly ops: PageOp[] = [];

  constructor(
    doc: PdfiumDocument,
    pagePtr: number,
    width: number,
    height: number,
  ) {
    this.doc = doc;
    this._m = doc._m;
    this._docPtr = doc._docPtr;
    this._pagePtr = pagePtr;
    this.width = width;
    this.height = height;
  }

  /** `x` to `x + width` as drawn: mirrored about the page's centre on a right-to-left page. */
  private left(x: number, width: number): number {
    return this.doc.rightToLeft ? this.width - x - width : x;
  }

  /** Draw text whose left end is at `x` and baseline at `y`. */
  drawText(text: string, options: DrawTextOptions): void {
    const { x, y, size, font, color, direction } = options;
    if (text.length === 0) return;
    if (font instanceof StandardFont) {
      this.drawStandardText(text, font, x, y, size, color);
      return;
    }
    const layout = font.layout(text, size, direction ?? this.doc.textDirection);
    const left = this.left(x, layout.width);
    this.doc._noteGlyphs(layout.glyphs);
    this.ops.push((fonts) => {
      for (const glyph of layout.glyphs) {
        this.emitGlyph(fonts, glyph, left + glyph.x, y + glyph.y, size, color);
      }
    });
  }

  private drawStandardText(
    text: string,
    font: StandardFont,
    x: number,
    y: number,
    size: number,
    color: PdfiumColor | undefined,
  ): void {
    const left = this.left(x, font.widthOfTextAtSize(text, size));
    this.ops.push(() => {
      const m = this._m;
      const obj = m.FPDFPageObj_NewTextObj(this._docPtr, font.name, size);
      if (!obj) return;
      const textPtr = copyToHeap(m, wideString(text));
      m.FPDFText_SetText(obj, textPtr);
      m.pdfium.wasmExports.free(textPtr);
      const [r, g, b, a] = colorToRGBA(color ?? rgb(0, 0, 0));
      m.FPDFPageObj_SetFillColor(obj, r, g, b, a);
      m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, left, y);
      m.FPDFPage_InsertObject(this._pagePtr, obj);
    });
  }

  // Marked for deletion on Embed PDF V3: see the file header.
  private emitGlyph(
    fonts: ReadonlyMap<EmbeddableFace, number>,
    glyph: PlacedGlyph,
    x: number,
    y: number,
    size: number,
    color: PdfiumColor | undefined,
  ): void {
    const m = this._m;
    const font = fonts.get(glyph.face);
    if (!font) return;
    const obj = m.FPDFPageObj_CreateTextObj(this._docPtr, font, size);
    if (!obj) return;
    const codes = copyToHeap(
      m,
      new Uint8Array(new Uint32Array([glyph.glyphId]).buffer),
    );
    m.FPDFText_SetCharcodes(obj, codes, 1);
    m.pdfium.wasmExports.free(codes);
    const [r, g, b, a] = colorToRGBA(color ?? rgb(0, 0, 0));
    m.FPDFPageObj_SetFillColor(obj, r, g, b, a);
    if (glyph.syntheticBold) {
      m.FPDFTextObj_SetTextRenderMode(obj, FPDF_TEXTRENDERMODE_FILL_STROKE);
      m.FPDFPageObj_SetStrokeColor(obj, r, g, b, a);
      m.FPDFPageObj_SetStrokeWidth(obj, size * SYNTHETIC_BOLD_STROKE);
    }
    m.FPDFPageObj_Transform(obj, 1, 0, 0, 1, x, y);
    if (glyph.actualText !== undefined) {
      const mark = m.FPDFPageObj_AddMark(obj, "Span");
      const value = pdfTextString(glyph.actualText);
      const valuePtr = copyToHeap(m, value);
      m.FPDFPageObjMark_SetBlobParam(
        this._docPtr,
        obj,
        mark,
        "ActualText",
        valuePtr,
        value.length,
      );
      m.pdfium.wasmExports.free(valuePtr);
    }
    m.FPDFPage_InsertObject(this._pagePtr, obj);
  }

  /**
   * Draw a rectangle on the page. API compatible with pdf-lib's `PDFPage.drawRectangle()`.
   */
  drawRectangle(options: DrawRectangleOptions): void {
    const { y, width, height, color, borderColor, borderWidth = 1 } = options;
    const x = this.left(options.x, width);
    this.ops.push(() => {
      const m = this._m;
      const pathPtr = m.FPDFPageObj_CreateNewPath(x, y);
      if (!pathPtr) return;

      m.FPDFPath_LineTo(pathPtr, x + width, y);
      m.FPDFPath_LineTo(pathPtr, x + width, y + height);
      m.FPDFPath_LineTo(pathPtr, x, y + height);
      m.FPDFPath_Close(pathPtr);

      if (color) {
        const [r, g, b, a] = colorToRGBA(color);
        m.FPDFPageObj_SetFillColor(pathPtr, r, g, b, a);
      }
      if (borderColor) {
        const [r, g, b, a] = colorToRGBA(borderColor);
        m.FPDFPageObj_SetStrokeColor(pathPtr, r, g, b, a);
        m.FPDFPageObj_SetStrokeWidth(pathPtr, borderWidth);
      }
      // Fill mode: 0 = none, 1 = alternate, 2 = winding
      m.FPDFPath_SetDrawMode(pathPtr, color ? 1 : 0, !!borderColor);
      m.FPDFPage_InsertObject(this._pagePtr, pathPtr);
    });
  }

  /**
   * Draw a line on the page. API compatible with pdf-lib's `PDFPage.drawLine()`.
   */
  drawLine(options: DrawLineOptions): void {
    const { thickness = 1, color } = options;
    const start = { x: this.left(options.start.x, 0), y: options.start.y };
    const end = { x: this.left(options.end.x, 0), y: options.end.y };
    this.ops.push(() => {
      const m = this._m;
      const pathPtr = m.FPDFPageObj_CreateNewPath(start.x, start.y);
      if (!pathPtr) return;
      m.FPDFPath_LineTo(pathPtr, end.x, end.y);
      if (color) {
        const [r, g, b, a] = colorToRGBA(color);
        m.FPDFPageObj_SetStrokeColor(pathPtr, r, g, b, a);
      }
      m.FPDFPageObj_SetStrokeWidth(pathPtr, thickness);
      // fillMode=0 (no fill), stroke=true
      m.FPDFPath_SetDrawMode(pathPtr, 0, true);
      m.FPDFPage_InsertObject(this._pagePtr, pathPtr);
    });
  }

  /**
   * Draw an image on the page. API compatible with pdf-lib's `PDFPage.drawImage()`.
   */
  drawImage(image: PdfiumImage, options: DrawImageOptions): void {
    const { y, width, height } = options;
    const x = this.left(options.x, width);
    this.ops.push(() => {
      embedBitmapImageOnPage(
        this._m,
        this._docPtr,
        this._pagePtr,
        { rgba: image._rgba, width: image.width, height: image.height },
        x,
        y,
        width,
        height,
      );
    });
  }

  /** Draws what was recorded and finalizes the content stream. Called by PdfiumDocument. */
  _generateContent(fonts: ReadonlyMap<EmbeddableFace, number>): void {
    for (const op of this.ops) op(fonts);
    this._m.FPDFPage_GenerateContent(this._pagePtr);
  }

  /** Close the page pointer. Called internally by PdfiumDocument. */
  _close(): void {
    this._m.FPDF_ClosePage(this._pagePtr);
  }
}

export interface PdfiumDocumentOptions {
  /** BCP 47 tag written as the document's natural language (/Lang). */
  language?: string;
  /**
   * Lays pages out right to left: every x is mirrored about the page's centre, and a line of text
   * reads right to left unless it starts with a left-to-right letter's run.
   */
  rightToLeft?: boolean;
}

interface FaceUse {
  glyphIds: Set<number>;
  codePoints: Set<number>;
}

export class PdfiumDocument {
  readonly _m: WrappedPdfiumModule;
  readonly _docPtr: number;
  readonly rightToLeft: boolean;
  private _pages: PdfiumPage[] = [];
  private _closed = false;
  private readonly faces = new Map<EmbeddableFace, FaceUse>();

  private constructor(
    m: WrappedPdfiumModule,
    docPtr: number,
    rightToLeft: boolean,
  ) {
    this._m = m;
    this._docPtr = docPtr;
    this.rightToLeft = rightToLeft;
  }

  /** Create a new empty PDF document. Drop-in replacement for `PDFDocument.create()`. */
  static async create(
    options: PdfiumDocumentOptions = {},
  ): Promise<PdfiumDocument> {
    const m = await getPdfiumModule();
    const docPtr = m.FPDF_CreateNewDocument();
    if (!docPtr) throw new Error("PDFium: failed to create document");
    if (options.language) {
      const tag = copyToHeap(m, wideString(options.language));
      m.FPDFCatalog_SetLanguage(docPtr, tag);
      m.pdfium.wasmExports.free(tag);
    }
    return new PdfiumDocument(m, docPtr, options.rightToLeft ?? false);
  }

  get textDirection(): TextDirection {
    return this.rightToLeft ? "rtl" : "auto";
  }

  /** Add a new page to the document. */
  addPage(dimensions: [number, number]): PdfiumPage {
    const [width, height] = dimensions;
    const insertIdx = this._pages.length;
    const pagePtr = this._m.FPDFPage_New(
      this._docPtr,
      insertIdx,
      width,
      height,
    );
    if (!pagePtr) throw new Error("PDFium: failed to create page");
    const page = new PdfiumPage(this, pagePtr, width, height);
    this._pages.push(page);
    return page;
  }

  /** Records glyphs a page drew, for the face subsets. Called by PdfiumPage. */
  _noteGlyphs(glyphs: readonly PlacedGlyph[]): void {
    for (const glyph of glyphs) {
      let use = this.faces.get(glyph.face);
      if (!use) {
        use = { glyphIds: new Set([0]), codePoints: new Set() };
        this.faces.set(glyph.face, use);
      }
      use.glyphIds.add(glyph.glyphId);
      if (glyph.codePoint !== undefined) use.codePoints.add(glyph.codePoint);
    }
  }

  /** Embed a PNG image from raw bytes. */
  async embedPng(bytes: Uint8Array | ArrayBuffer): Promise<PdfiumImage> {
    return this._decodeImage(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      "image/png",
    );
  }

  /** Embed a JPEG image from raw bytes. */
  async embedJpg(bytes: Uint8Array | ArrayBuffer): Promise<PdfiumImage> {
    return this._decodeImage(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      "image/jpeg",
    );
  }

  /** Get the number of pages. */
  getPageCount(): number {
    return this._pages.length;
  }

  /** Save the document and return the PDF bytes. The document cannot be used afterwards. */
  async save(): Promise<Uint8Array> {
    const m = this._m;
    const fonts = new Map<EmbeddableFace, number>();
    const buffers: number[] = [];
    try {
      for (const [face, use] of this.faces) {
        const bytes = face.subset(use.glyphIds, use.codePoints);
        const ptr = copyToHeap(m, bytes);
        buffers.push(ptr);
        const font = m.FPDFText_LoadFont(
          this._docPtr,
          ptr,
          bytes.length,
          FPDF_FONT_TRUETYPE,
          true,
        );
        if (!font) throw new Error(`PDFium: failed to embed ${face.key}`);
        fonts.set(face, font);
      }
      for (const page of this._pages) page._generateContent(fonts);
      return new Uint8Array(await saveRawDocument(this._docPtr));
    } finally {
      this._closePages();
      for (const font of fonts.values()) m.FPDFFont_Close(font);
      this.close();
      for (const ptr of buffers) m.pdfium.wasmExports.free(ptr);
    }
  }

  /**
   * Frees the native document and its pages without saving. Call it when building fails, since
   * only save() frees them otherwise. Safe to call more than once, and after save().
   */
  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._closePages();
    this._m.FPDF_CloseDocument(this._docPtr);
  }

  private _closePages(): void {
    for (const page of this._pages) page._close();
    this._pages = [];
  }

  /**
   * Decode image bytes to RGBA pixel data via canvas.
   * PDFium's image object APIs require bitmap data.
   */
  private _decodeImage(
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<PdfiumImage> {
    return new Promise((resolve, reject) => {
      const blob = new Blob([bytes as BlobPart], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            URL.revokeObjectURL(url);
            reject(new Error("Canvas 2D context unavailable"));
            return;
          }
          ctx.drawImage(img, 0, 0);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          resolve(
            new PdfiumImage(
              new Uint8Array(imageData.data.buffer),
              canvas.width,
              canvas.height,
            ),
          );
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Failed to decode image"));
      };
      img.src = url;
    });
  }
}
