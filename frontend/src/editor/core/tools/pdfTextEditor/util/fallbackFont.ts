import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { RGBA } from "@editor/tools/pdfTextEditor/types";
import { FontRef } from "@editor/tools/pdfTextEditor/model/FontRef";
import { parseTrueTypeCmap } from "@editor/tools/pdfTextEditor/charcode/CmapResolver";
import {
  drawnTooNarrow,
  visibleCodePoints,
} from "@editor/tools/pdfTextEditor/util/deviceFontEmbed";
import { writeUtf16 } from "@editor/services/pdfiumService";
import { fetchFontBytes } from "@editor/services/fontFetch";
import { serverFontsGeneration } from "@editor/tools/pdfTextEditor/util/serverFonts";

/** Client-side Unicode fallback font, served by the backend's `/fonts/**` route. */
const FALLBACK_FONT_ID = "__unicode_fallback";
// FPDF_FONT_TRUETYPE; the trailing `true` makes it a composite (CID) font so
// FPDFText_SetText can address Unicode code points beyond 255.
const FPDF_FONT_TRUETYPE = 2;

let bytesPromise: Promise<Uint8Array | null> | null = null;
let cachedBytes: Uint8Array | null = null;
let fallbackCoverage: Map<number, number> | null = null;
const docCoverage = new WeakMap<EditorDocument, Map<number, number>>();
let loadedGeneration = -1;

function syncGeneration(): number {
  const generation = serverFontsGeneration();
  if (loadedGeneration !== generation) {
    const hadFallback = !!bytesPromise || !!cachedBytes;
    loadedGeneration = generation;
    bytesPromise = null;
    cachedBytes = null;
    fallbackCoverage = null;
    if (hadFallback) {
      queueMicrotask(() => {
        if (loadedGeneration === generation && !bytesPromise) {
          void preloadFallbackFontBytes();
        }
      });
    }
  }
  return generation;
}

function coverageForCachedBytes(): Map<number, number> | null {
  if (!fallbackCoverage && cachedBytes) {
    fallbackCoverage = parseTrueTypeCmap(cachedBytes);
  }
  return fallbackCoverage;
}

// True if the fallback font has a glyph for every non-whitespace code point of
// `text`.
function fallbackFontCovers(
  text: string,
  coverage: Map<number, number> | null = coverageForCachedBytes(),
): boolean {
  if (!coverage) return true;
  return visibleCodePoints(text).every((cp) => coverage.has(cp));
}

/**
 * True when the fallback face can draw every visible character of `text`.
 * A document that already owns the embedded face stays drawable after a
 * server-font reset clears the session cache.
 */
export function fallbackFontDraws(text: string, doc?: EditorDocument): boolean {
  syncGeneration();
  const ownedCoverage =
    doc && doc.ownedFont(FALLBACK_FONT_ID) ? docCoverage.get(doc) : undefined;
  if (ownedCoverage) return fallbackFontCovers(text, ownedCoverage);
  return isFallbackFontReady() && fallbackFontCovers(text);
}

interface ExtendedPdfiumRuntime {
  HEAPU8: Uint8Array;
}

/** Fetch the bundled fallback TTF once. Safe to call repeatedly. */
export function preloadFallbackFontBytes(): Promise<Uint8Array | null> {
  const generation = syncGeneration();
  if (bytesPromise) return bytesPromise;
  let job: Promise<Uint8Array | null> | undefined = undefined;
  job = (async () => {
    // Use the authenticated static route rather than the manifest-backed API:
    // desktop API requests may accept self-signed servers, and this face is
    // embedded in edited PDFs. It also shares the byte cache with reports.
    const bytes = await fetchFontBytes("NotoSans-Regular.ttf");
    if (generation !== serverFontsGeneration()) return null;
    if (!bytes) {
      // Don't cache the failure: a transient 404/503 would otherwise
      // disable the Unicode fallback for the whole session.
      if (bytesPromise === job) bytesPromise = null;
      return null;
    }
    cachedBytes = bytes;
    return cachedBytes;
  })();
  bytesPromise = job;
  return job;
}

/** Test/debug hook: bytes are loaded and a fallback emit is possible. */
export function isFallbackFontReady(): boolean {
  syncGeneration();
  return !!cachedBytes && cachedBytes.length > 0;
}

// Embed the Unicode fallback font into `doc` (once) and return its FPDF font
// handle, or 0 when the bytes aren't ready or the load failed.
export function loadFallbackFontInto(doc: EditorDocument): number {
  const existing = doc.ownedFont(FALLBACK_FONT_ID);
  if (existing) return existing.pointer;
  // Idempotent - makes sure later edits find the bytes ready even if the
  // first non-Latin edit raced the fetch.
  void preloadFallbackFontBytes();
  const bytes = cachedBytes;
  if (!bytes || bytes.length === 0) return 0;

  const m = doc.module;
  const len = bytes.length;
  const ptr = m.pdfium.wasmExports.malloc(len);
  if (!ptr) return 0;
  try {
    (m.pdfium as typeof m.pdfium & ExtendedPdfiumRuntime).HEAPU8.set(
      bytes,
      ptr,
    );
    const fontPtr = m.FPDFText_LoadFont(
      doc.docPtr,
      ptr,
      len,
      FPDF_FONT_TRUETYPE,
      true,
    );
    if (!fontPtr) {
      m.pdfium.wasmExports.free(ptr);
      return 0;
    }
    doc.recordEmbeddedFontFile(bytes);
    const coverage = fallbackCoverage ?? parseTrueTypeCmap(bytes);
    if (coverage) {
      fallbackCoverage = coverage;
      docCoverage.set(doc, coverage);
    }
    doc.registerOwnedFont(
      new FontRef({
        id: FALLBACK_FONT_ID,
        descriptor: {
          id: FALLBACK_FONT_ID,
          family: "Noto Sans",
          style: "normal",
          weight: "normal",
          bundled: true,
        },
        pointer: fontPtr,
        owned: true,
        // Free BOTH the font handle and its backing buffer on doc dispose.
        closeFn: (p) => {
          try {
            m.FPDFFont_Close(p);
          } catch {
            /* best-effort */
          }
          try {
            m.pdfium.wasmExports.free(ptr);
          } catch {
            /* best-effort */
          }
        },
      }),
    );
    return fontPtr;
  } catch {
    try {
      m.pdfium.wasmExports.free(ptr);
    } catch {
      /* best-effort */
    }
    return 0;
  }
}

interface CreateTextObjModule {
  FPDFPageObj_CreateTextObj?: (
    doc: number,
    font: number,
    size: number,
  ) => number;
}

// Emit ONE text object for `text` in the embedded Unicode fallback font, placed
// at (x, y) with `fill`, inserted into the page.
export function emitFallbackTextObject(
  doc: EditorDocument,
  page: Page,
  text: string,
  size: number,
  fill: RGBA,
  x: number,
  y: number,
): number {
  const fb = loadFallbackFontInto(doc);
  if (!fb) return 0;
  if (!fallbackFontCovers(text, docCoverage.get(doc))) return 0;
  const m = doc.module;
  const create = (m as unknown as CreateTextObjModule)
    .FPDFPageObj_CreateTextObj;
  if (typeof create !== "function") return 0;
  const fp = create(doc.docPtr, fb, size);
  if (!fp) return 0;
  const tp = writeUtf16(m, text);
  try {
    m.FPDFText_SetText(fp, tp);
  } finally {
    m.pdfium.wasmExports.free(tp);
  }
  m.FPDFPageObj_SetFillColor(fp, fill.r, fill.g, fill.b, fill.a);
  m.FPDFPageObj_Transform(fp, 1, 0, 0, 1, x, y);
  m.FPDFPage_InsertObject(page.pagePtr, fp);
  if (drawnTooNarrow(m, fp, text, size, x)) {
    try {
      m.FPDFPage_RemoveObject(page.pagePtr, fp);
    } catch {
      /* best-effort */
    }
    try {
      m.FPDFPageObj_Destroy(fp);
    } catch {
      /* best-effort */
    }
    return 0;
  }
  return fp;
}
