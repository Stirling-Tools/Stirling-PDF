/**
 * Reads what pages draw, for auto crop: their text as runs, and the patches
 * of ink a small render shows. Works against an explicit module, so the same
 * code runs in the render worker and on the main thread; like
 * pdfiumRenderCore, nothing here may import pdfiumService.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { drawnCodePoint } from "@editor/tools/pdfTextEditor/pdfium/lineEndHyphen";
import {
  dropLoneInk,
  findInkBlobs,
  inkThreshold,
} from "@editor/utils/autoCrop";
import type { PageGeometry, ViewRect } from "@editor/utils/pageCrops";

/** FPDF_ANNOT (0x01) | FPDF_REVERSE_BYTE_ORDER (0x10), which gives RGBA. */
const INK_RENDER_FLAGS = 0x01 | 0x10;
/** Most pixels an ink render takes, twice an A0 sheet at 72 dpi: PDFium aborts when its heap runs out. */
const MAX_INK_PIXELS = 16_000_000;
/** Ink this close, in rendered pixels, joins one patch: 6 pt, about a word space at 10 pt. */
const JOIN_RADIUS = 6;
/** Along the line, as a share of the font size: a wider gap starts a new run, as between table cells. */
const RUN_GAP = 0.8;
/** Across the line, as a share of the font size: a bigger step starts a new run. */
const LINE_STEP = 0.3;
/** How far from square to the page, in radians, text can be turned and still have an upright box. */
const SQUARE_TOLERANCE = 0.05;

const WIDGET = 20;
/** FreeText, Line, Polygon and PolyLine: PDFium draws nothing for one stored without an appearance. */
const UNDRAWN_SUBTYPES = new Set([3, 4, 7, 8]);
/** Hidden (0x02) | NoView (0x20). */
const UNSEEN_FLAGS = 0x02 | 0x20;

export interface PageToRead {
  /** 0-based. */
  index: number;
  /** Also render the page, for its ink. */
  withInk: boolean;
}

/** Text on one line, in view space (see utils/pageCrops). */
export interface TextRun {
  text: string;
  /** From the baseline to one font size above it. For text set at an angle, the box around its glyphs. */
  rect: ViewRect;
  /** Reads left to right, the right way up, as the page is displayed. */
  upright: boolean;
  /** Text space to view space, but y-up, scaled by the font size. */
  matrix: { a: number; b: number; c: number; d: number; e: number; f: number };
}

export interface PageReading {
  geometry: PageGeometry;
  /** As displayed, in points. */
  size: { width: number; height: number };
  runs: TextRun[];
  /** Null when the ink was not asked for. */
  ink: ViewRect[] | null;
}

type Runtime = WrappedPdfiumModule["pdfium"] & { HEAPU8: Uint8Array };

interface Vector {
  x: number;
  y: number;
}

/** User space to y-up view space: a turn by the page's rotation, then a shift. */
interface ViewTransform {
  turn: (v: Vector) => Vector;
  point: (v: Vector) => Vector;
}

function readGeometry(m: WrappedPdfiumModule, pagePtr: number): PageGeometry {
  const rotate = (m.FPDFPage_GetRotation(pagePtr) & 3) * 90;
  const rect = m.pdfium.wasmExports.malloc(16); // FS_RECTF: left, top, right, bottom
  try {
    if (m.FPDF_GetPageBoundingBox(pagePtr, rect)) {
      const [left, top, right, bottom] = [0, 4, 8, 12].map((offset) =>
        m.pdfium.getValue(rect + offset, "float"),
      );
      if (right > left && top > bottom) {
        return { view: [left, bottom, right, top], rotate };
      }
    }
  } finally {
    m.pdfium.wasmExports.free(rect);
  }
  const width = m.FPDF_GetPageWidthF(pagePtr);
  const height = m.FPDF_GetPageHeightF(pagePtr);
  return {
    view: rotate % 180 ? [0, 0, height, width] : [0, 0, width, height],
    rotate,
  };
}

function viewTransform({ view, rotate }: PageGeometry): ViewTransform {
  const [x0, y0, x1, y1] = view;
  const turns: Record<number, [(v: Vector) => Vector, Vector]> = {
    0: [(v) => v, { x: x0, y: y0 }],
    90: [({ x, y }) => ({ x: y, y: -x }), { x: x1, y: y0 }],
    180: [({ x, y }) => ({ x: -x, y: -y }), { x: x1, y: y1 }],
    270: [({ x, y }) => ({ x: -y, y: x }), { x: x0, y: y1 }],
  };
  // The second entry is the user-space corner displayed at the bottom left.
  const [turn, corner] = turns[rotate];
  return {
    turn,
    point: (v) => turn({ x: v.x - corner.x, y: v.y - corner.y }),
  };
}

/** One drawn character, in y-up view space. */
interface Glyph {
  text: string;
  origin: Vector;
  box: { left: number; bottom: number; right: number; top: number };
  style: GlyphStyle;
}

interface GlyphStyle {
  size: number;
  /** Unit vector along the line. */
  along: Vector;
  /** Text space's axes, scaled by the font size. */
  xAxis: Vector;
  yAxis: Vector;
}

const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;

/** The stretch `glyph` covers along the line. */
function extent({ box, style }: Glyph): [number, number] {
  const ends = [
    { x: box.left, y: box.bottom },
    { x: box.right, y: box.bottom },
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
  ].map((corner) => dot(corner, style.along));
  return [Math.min(...ends), Math.max(...ends)];
}

function continuesRun(previous: Glyph, next: Glyph): boolean {
  const { along, size } = previous.style;
  if (dot(along, next.style.along) < Math.cos(SQUARE_TOLERANCE)) return false;
  const step = {
    x: next.origin.x - previous.origin.x,
    y: next.origin.y - previous.origin.y,
  };
  const across = Math.abs(step.x * -along.y + step.y * along.x);
  if (across > size * LINE_STEP) return false;
  const [from, to] = extent(previous);
  const [nextFrom, nextTo] = extent(next);
  // Either way along the line: right-to-left text steps backwards.
  return Math.max(nextFrom - to, from - nextTo) <= size * RUN_GAP;
}

function toRun(
  glyphs: readonly Glyph[],
  text: string,
  pageHeight: number,
): TextRun {
  const { origin, style } = glyphs[0];
  const { along } = style;
  const size = Math.max(...glyphs.map((glyph) => glyph.style.size));
  let left = Math.min(...glyphs.map((g) => Math.min(g.box.left, g.origin.x)));
  let right = Math.max(...glyphs.map((g) => Math.max(g.box.right, g.origin.x)));
  let bottom = Math.min(
    ...glyphs.map((g) => Math.min(g.box.bottom, g.origin.y)),
  );
  let top = Math.max(...glyphs.map((g) => Math.max(g.box.top, g.origin.y)));
  const horizontal = Math.abs(along.y) <= SQUARE_TOLERANCE;
  const vertical = Math.abs(along.x) <= SQUARE_TOLERANCE;
  if (horizontal) {
    bottom = style.yAxis.y >= 0 ? origin.y : origin.y - size;
    top = bottom + size;
  } else if (vertical) {
    left = style.yAxis.x >= 0 ? origin.x : origin.x - size;
    right = left + size;
  }
  return {
    text,
    rect: {
      x: left,
      y: pageHeight - top,
      width: right - left,
      height: top - bottom,
    },
    upright: horizontal && along.x > 0 && style.yAxis.y >= 0,
    matrix: {
      a: style.xAxis.x,
      b: style.xAxis.y,
      c: style.yAxis.x,
      d: style.yAxis.y,
      e: origin.x,
      f: origin.y,
    },
  };
}

function readRuns(
  m: WrappedPdfiumModule,
  pagePtr: number,
  transform: ViewTransform,
  pageHeight: number,
): TextRun[] {
  const textPage = m.FPDFText_LoadPage(pagePtr);
  if (!textPage) return [];
  const buffer = m.pdfium.wasmExports.malloc(32); // four doubles, or FS_MATRIX's six floats
  const double = (index: number) =>
    m.pdfium.getValue(buffer + index * 8, "double");
  const float = (index: number) =>
    m.pdfium.getValue(buffer + index * 4, "float");

  const readStyle = (index: number): GlyphStyle | null => {
    if (!m.FPDFText_GetMatrix(textPage, index, buffer)) return null;
    const fontSize = m.FPDFText_GetFontSize(textPage, index) || 1;
    const scaled = (x: number, y: number) =>
      transform.turn({ x: x * fontSize, y: y * fontSize });
    const xAxis = scaled(float(0), float(1));
    const yAxis = scaled(float(2), float(3));
    const size = Math.hypot(yAxis.x, yAxis.y);
    const length = Math.hypot(xAxis.x, xAxis.y);
    if (!(size > 0 && length > 0)) return null;
    const along = { x: xAxis.x / length, y: xAxis.y / length };
    return { size, along, xAxis, yAxis };
  };

  const readGlyph = (index: number, style: GlyphStyle): Glyph | null => {
    if (!m.FPDFText_GetCharOrigin(textPage, index, buffer, buffer + 8)) {
      return null;
    }
    const origin = transform.point({ x: double(0), y: double(1) });
    if (
      !m.FPDFText_GetCharBox(
        textPage,
        index,
        buffer,
        buffer + 8,
        buffer + 16,
        buffer + 24,
      )
    ) {
      return null;
    }
    const a = transform.point({ x: double(0), y: double(2) });
    const b = transform.point({ x: double(1), y: double(3) });
    return {
      text: String.fromCodePoint(
        drawnCodePoint(m.FPDFText_GetUnicode(textPage, index)),
      ),
      origin,
      box: {
        left: Math.min(a.x, b.x),
        bottom: Math.min(a.y, b.y),
        right: Math.max(a.x, b.x),
        top: Math.max(a.y, b.y),
      },
      style,
    };
  };

  const runs: TextRun[] = [];
  let glyphs: Glyph[] = [];
  let text = "";
  const flush = () => {
    if (glyphs.length > 0) runs.push(toRun(glyphs, text.trim(), pageHeight));
    glyphs = [];
    text = "";
  };
  let styledObject = 0;
  let style: GlyphStyle | null = null;
  try {
    const count = m.FPDFText_CountChars(textPage);
    for (let index = 0; index < count; index++) {
      const unicode = m.FPDFText_GetUnicode(textPage, index);
      // Spaces, drawn or added by PDFium, join words; line ends are found by position.
      if (/\s/.test(String.fromCodePoint(drawnCodePoint(unicode)))) {
        text += " ";
        continue;
      }
      const object = m.FPDFText_GetTextObject(textPage, index);
      if (!object || object !== styledObject) style = readStyle(index);
      styledObject = object;
      const glyph = style && readGlyph(index, style);
      if (!glyph) continue;
      const previous = glyphs.at(-1);
      if (previous && !continuesRun(previous, glyph)) flush();
      glyphs.push(glyph);
      text += glyph.text;
    }
    flush();
  } finally {
    m.pdfium.wasmExports.free(buffer);
    m.FPDFText_ClosePage(textPage);
  }
  return runs;
}

/**
 * What the page's annotations need beyond FPDF_RenderPageBitmap: whether any
 * is a form field, which only the form layer draws, and the boxes of those
 * PDFium leaves undrawn though viewers show them.
 */
function readAnnotations(
  m: WrappedPdfiumModule,
  pagePtr: number,
  transform: ViewTransform,
  pageHeight: number,
): { hasFields: boolean; undrawn: ViewRect[] } {
  let hasFields = false;
  const undrawn: ViewRect[] = [];
  const rect = m.pdfium.wasmExports.malloc(16); // FS_RECTF: left, top, right, bottom
  try {
    const count = m.FPDFPage_GetAnnotCount(pagePtr);
    for (let index = 0; index < count; index++) {
      const annotation = m.FPDFPage_GetAnnot(pagePtr, index);
      if (!annotation) continue;
      const subtype = m.FPDFAnnot_GetSubtype(annotation);
      if (subtype === WIDGET) hasFields = true;
      if (
        UNDRAWN_SUBTYPES.has(subtype) &&
        !(m.FPDFAnnot_GetFlags(annotation) & UNSEEN_FLAGS) &&
        // In bytes, counting a two-byte terminator.
        m.FPDFAnnot_GetAP(annotation, 0, 0, 0) <= 2 &&
        m.FPDFAnnot_GetRect(annotation, rect)
      ) {
        const [left, top, right, bottom] = [0, 4, 8, 12].map((offset) =>
          m.pdfium.getValue(rect + offset, "float"),
        );
        const a = transform.point({ x: left, y: bottom });
        const b = transform.point({ x: right, y: top });
        undrawn.push({
          x: Math.min(a.x, b.x),
          y: pageHeight - Math.max(a.y, b.y),
          width: Math.abs(a.x - b.x),
          height: Math.abs(a.y - b.y),
        });
      }
      m.FPDFPage_CloseAnnot(annotation);
    }
  } finally {
    m.pdfium.wasmExports.free(rect);
  }
  return { hasFields, undrawn };
}

/** The document's form layer, opened on first use: most documents have none. */
class FormLayer {
  private info = 0;
  private env = 0;

  constructor(
    private readonly m: WrappedPdfiumModule,
    private readonly docPtr: number,
  ) {}

  draw(bitmap: number, pagePtr: number, width: number, height: number): void {
    const { m } = this;
    if (!this.info) {
      this.info = m.PDFiumExt_OpenFormFillInfo();
      this.env = m.PDFiumExt_InitFormFillEnvironment(this.docPtr, this.info);
    }
    if (!this.env) return;
    m.FPDF_FFLDraw(
      this.env,
      bitmap,
      pagePtr,
      0,
      0,
      width,
      height,
      0,
      INK_RENDER_FLAGS,
    );
    // Drawing registers the page with the form layer, which must let go of it before it closes.
    m.FORM_OnBeforeClosePage(pagePtr, this.env);
  }

  close(): void {
    if (this.env) this.m.PDFiumExt_ExitFormFillEnvironment(this.env);
    if (this.info) this.m.PDFiumExt_CloseFormFillInfo(this.info);
  }
}

function readInk(
  m: WrappedPdfiumModule,
  pagePtr: number,
  size: { width: number; height: number },
  form: FormLayer | null,
): ViewRect[] {
  // 72 dpi, so a point is a pixel, unless the page is too big for that.
  const scale = Math.min(
    1,
    Math.sqrt(MAX_INK_PIXELS / (size.width * size.height)),
  );
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const bitmap = m.FPDFBitmap_Create(width, height, 0);
  if (!bitmap) throw new Error("PDFium: no memory to render the page");
  const luminance = new Uint8Array(width * height);
  const histogram = new Uint32Array(256);
  try {
    m.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
    m.FPDF_RenderPageBitmap(
      bitmap,
      pagePtr,
      0,
      0,
      width,
      height,
      0,
      INK_RENDER_FLAGS,
    );
    form?.draw(bitmap, pagePtr, width, height);
    const pixels = m.FPDFBitmap_GetBuffer(bitmap);
    const stride = m.FPDFBitmap_GetStride(bitmap);
    // Read after rendering: growing the WASM memory detaches earlier views.
    const heap = (m.pdfium as Runtime).HEAPU8;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = pixels + y * stride + x * 4;
        const value = Math.round(
          0.299 * heap[o] + 0.587 * heap[o + 1] + 0.114 * heap[o + 2],
        );
        luminance[y * width + x] = value;
        histogram[value]++;
      }
    }
  } finally {
    m.FPDFBitmap_Destroy(bitmap);
  }
  const threshold = inkThreshold(histogram);
  const mask = luminance.map((value) => (value < threshold ? 1 : 0));
  return findInkBlobs(
    dropLoneInk(mask, width, height),
    width,
    height,
    JOIN_RADIUS,
  ).map((box) => ({
    x: box.x0 / scale,
    y: box.y0 / scale,
    width: (box.x1 - box.x0) / scale,
    height: (box.y1 - box.y0) / scale,
  }));
}

function readPage(
  m: WrappedPdfiumModule,
  docPtr: number,
  { index, withInk }: PageToRead,
  form: FormLayer,
): PageReading {
  const pagePtr = m.FPDF_LoadPage(docPtr, index);
  if (!pagePtr) throw new Error(`PDFium: failed to load page ${index}`);
  try {
    const geometry = readGeometry(m, pagePtr);
    const [x0, y0, x1, y1] = geometry.view;
    const size =
      geometry.rotate % 180
        ? { width: y1 - y0, height: x1 - x0 }
        : { width: x1 - x0, height: y1 - y0 };
    const transform = viewTransform(geometry);
    const runs = readRuns(m, pagePtr, transform, size.height);
    if (!withInk) return { geometry, size, runs, ink: null };
    const { hasFields, undrawn } = readAnnotations(
      m,
      pagePtr,
      transform,
      size.height,
    );
    const drawn = readInk(m, pagePtr, size, hasFields ? form : null);
    return { geometry, size, runs, ink: [...drawn, ...undrawn] };
  } finally {
    m.FPDF_ClosePage(pagePtr);
  }
}

/** Reads `pages` of an open document, one reading each, in the same order. */
export function readPageContents(
  m: WrappedPdfiumModule,
  docPtr: number,
  pages: readonly PageToRead[],
): PageReading[] {
  const form = new FormLayer(m, docPtr);
  try {
    return pages.map((page) => readPage(m, docPtr, page, form));
  } finally {
    form.close();
  }
}
