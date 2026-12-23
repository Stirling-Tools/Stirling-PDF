/**
 * pdfiumBitmapUtils — Shared utilities for working with PDFium WASM bitmaps.
 *
 * Centralises the RGBA→BGRA pixel conversion and image-to-page-object
 * embedding that previously appeared (copy-pasted) in at least 5 files.
 *
 * Performance note: instead of calling `m.pdfium.setValue()` per pixel
 * (which crosses the JS↔WASM FFI boundary on every call), we perform
 * the colour-channel swizzle in a plain JS TypedArray and then bulk-
 * copy the result into the WASM heap with a single `HEAPU8.set()`.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { ExtendedPdfiumRuntime } from "@editor/services/pdfiumService";

/** FPDF_ANNOT_LINK */
export const FPDF_ANNOT_LINK = 4;
/** FPDF_ANNOT_WIDGET (form field) */
export const FPDF_ANNOT_WIDGET = 20;
/** FPDF_ANNOT_INK */
export const FPDF_ANNOT_INK = 15;
/** FPDF_ANNOT_LINE */
export const FPDF_ANNOT_LINE = 3;
/** PDFACTION_GOTO */
export const PDFACTION_GOTO = 1;
/** PDFACTION_URI */
export const PDFACTION_URI = 3;
/** FLAT_PRINT (for FPDFPage_Flatten) */
export const FLAT_PRINT = 2;

/**
 * Convert an RGBA pixel buffer to BGRA (PDFium's expected format) **in place
 * inside the WASM heap** with a single bulk memcpy.
 *
 * When `stride === width * 4` the copy is a single `HEAPU8.set()`.
 * When the bitmap has padding (stride > width * 4), rows are copied
 * individually to skip the padding bytes.
 *
 * This is ~100× faster than per-pixel `m.pdfium.setValue()` calls for
 * large images.
 */
export function copyRgbaToBgraHeap(
  m: WrappedPdfiumModule,
  rgba: Uint8Array | Uint8ClampedArray,
  bufferPtr: number,
  width: number,
  height: number,
  stride: number,
): void {
  const rowBytes = width * 4;

  if (stride === rowBytes) {
    // Fast path: no padding — single bulk copy after swizzle
    const bgra = new Uint8Array(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      bgra[i] = rgba[i + 2]; // B
      bgra[i + 1] = rgba[i + 1]; // G
      bgra[i + 2] = rgba[i]; // R
      bgra[i + 3] = rgba[i + 3]; // A
    }
    (m.pdfium as typeof m.pdfium & ExtendedPdfiumRuntime).HEAPU8.set(
      bgra,
      bufferPtr,
    );
  } else {
    // Stride has padding — swizzle + copy row by row
    const rowBuf = new Uint8Array(rowBytes);
    const heap = (m.pdfium as typeof m.pdfium & ExtendedPdfiumRuntime).HEAPU8;
    for (let y = 0; y < height; y++) {
      const srcRowStart = y * rowBytes;
      for (let x = 0; x < rowBytes; x += 4) {
        rowBuf[x] = rgba[srcRowStart + x + 2]; // B
        rowBuf[x + 1] = rgba[srcRowStart + x + 1]; // G
        rowBuf[x + 2] = rgba[srcRowStart + x]; // R
        rowBuf[x + 3] = rgba[srcRowStart + x + 3]; // A
      }
      heap.set(rowBuf, bufferPtr + y * stride);
    }
  }
}
export interface DecodedImage {
  rgba: Uint8Array;
  width: number;
  height: number;
}

/** PDF affine matrix [a b c d e f]; an image object maps its unit square through it. */
export type PdfMatrix = [number, number, number, number, number, number];

/** The matrix that draws an image object upright, filling the given rect. */
export function rectMatrix(
  pdfX: number,
  pdfY: number,
  drawWidth: number,
  drawHeight: number,
): PdfMatrix {
  return [drawWidth, 0, 0, drawHeight, pdfX, pdfY];
}

export function setImageObjectMatrix(
  m: WrappedPdfiumModule,
  imageObjPtr: number,
  matrix: PdfMatrix,
): boolean {
  const matrixPtr = m.pdfium.wasmExports.malloc(6 * 4);
  try {
    matrix.forEach((value, i) =>
      m.pdfium.setValue(matrixPtr + i * 4, value, "float"),
    );
    return m.FPDFPageObj_SetMatrix(imageObjPtr, matrixPtr);
  } finally {
    m.pdfium.wasmExports.free(matrixPtr);
  }
}

/**
 * Create a PDFium image object from decoded pixels, stored Flate-compressed,
 * with no placement yet. Returns 0 on failure.
 *
 * The caller owns the returned object until it is inserted into a page or
 * appended to an annotation. Destroy it with FPDFPageObj_Destroy otherwise.
 */
export function createUnplacedBitmapImageObject(
  m: WrappedPdfiumModule,
  docPtr: number,
  image: DecodedImage,
): number {
  const bitmapPtr = m.FPDFBitmap_Create(image.width, image.height, 1);
  if (!bitmapPtr) return 0;

  try {
    const bufferPtr = m.FPDFBitmap_GetBuffer(bitmapPtr);
    const stride = m.FPDFBitmap_GetStride(bitmapPtr);

    copyRgbaToBgraHeap(
      m,
      image.rgba,
      bufferPtr,
      image.width,
      image.height,
      stride,
    );

    const imageObjPtr = m.FPDFPageObj_NewImageObj(docPtr);
    if (!imageObjPtr) return 0;

    if (!m.FPDFImageObj_SetBitmap(0, 0, imageObjPtr, bitmapPtr)) {
      m.FPDFPageObj_Destroy(imageObjPtr);
      return 0;
    }
    return imageObjPtr;
  } finally {
    // FPDFImageObj_SetBitmap copies the bitmap data into the image object.
    m.FPDFBitmap_Destroy(bitmapPtr);
  }
}

/**
 * Create a PDFium image page object from decoded pixels, filling the rect.
 *
 * The caller owns the returned object until it is inserted into a page or
 * appended to an annotation. Destroy it with FPDFPageObj_Destroy on failure.
 */
export function createBitmapImageObject(
  m: WrappedPdfiumModule,
  docPtr: number,
  image: DecodedImage,
  pdfX: number,
  pdfY: number,
  drawWidth: number,
  drawHeight: number,
): number | null {
  const imageObjPtr = createUnplacedBitmapImageObject(m, docPtr, image);
  if (!imageObjPtr) return null;
  if (
    !setImageObjectMatrix(
      m,
      imageObjPtr,
      rectMatrix(pdfX, pdfY, drawWidth, drawHeight),
    )
  ) {
    m.FPDFPageObj_Destroy(imageObjPtr);
    return null;
  }
  return imageObjPtr;
}

// Create a PDFium bitmap from decoded RGBA pixels, attach it to a new image
// page object, position it via an affine matrix, and insert it into the page.
export function embedBitmapImageOnPage(
  m: WrappedPdfiumModule,
  docPtr: number,
  pagePtr: number,
  image: DecodedImage,
  pdfX: number,
  pdfY: number,
  drawWidth: number,
  drawHeight: number,
): number {
  const imageObjPtr = createBitmapImageObject(
    m,
    docPtr,
    image,
    pdfX,
    pdfY,
    drawWidth,
    drawHeight,
  );
  if (!imageObjPtr) return 0;

  m.FPDFPage_InsertObject(pagePtr, imageObjPtr);
  return imageObjPtr;
}
interface JpegRuntime {
  addFunction: (fn: (...args: number[]) => number, sig: string) => number;
  removeFunction: (ptr: number) => void;
  HEAPU8: Uint8Array;
}

interface JpegImageModule {
  FPDFImageObj_LoadJpegFileInline?: (
    pages: number,
    count: number,
    imageObject: number,
    fileAccess: number,
  ) => boolean;
}

/**
 * Create an image object holding `jpegBytes` WITHOUT re-encoding - the original
 * JPEG stream is stored directly (DCTDecode), so the output stays small. EXIF
 * orientation is not applied; PDF readers ignore it.
 *
 * Returns 0 on failure. The caller owns the object until it is inserted into a
 * page; destroy it with FPDFPageObj_Destroy otherwise.
 */
export function createJpegImageObject(
  m: WrappedPdfiumModule,
  docPtr: number,
  jpegBytes: Uint8Array,
): number {
  const rt = m.pdfium as unknown as JpegRuntime;
  const loadJpeg = (m as unknown as JpegImageModule)
    .FPDFImageObj_LoadJpegFileInline;
  if (!loadJpeg || typeof rt.addFunction !== "function") return 0;

  const imageObjPtr = m.FPDFPageObj_NewImageObj(docPtr);
  if (!imageObjPtr) return 0;

  const len = jpegBytes.length;
  // m_GetBlock(param, position, pBuf, size): copy the requested slice into the
  // WASM heap.
  const getBlock = (
    _param: number,
    position: number,
    pBuf: number,
    size: number,
  ): number => {
    if (position < 0 || position + size > len) return 0;
    rt.HEAPU8.set(jpegBytes.subarray(position, position + size), pBuf);
    return size;
  };
  const fnPtr = rt.addFunction(getBlock, "iiiii");
  // FPDF_FILEACCESS = { unsigned long m_FileLen; GetBlock* m_GetBlock; void* m_Param } (12 bytes, wasm32).
  const faPtr = m.pdfium.wasmExports.malloc(12);
  m.pdfium.setValue(faPtr, len, "i32");
  m.pdfium.setValue(faPtr + 4, fnPtr, "i32");
  m.pdfium.setValue(faPtr + 8, 0, "i32");
  // cwrapped boolean call - returns false on error rather than throwing, so no
  // try/finally is needed around it; free the shim + struct right after.
  const loaded = !!loadJpeg(0, 0, imageObjPtr, faPtr);
  m.pdfium.wasmExports.free(faPtr);
  try {
    rt.removeFunction(fnPtr);
  } catch {
    /* best-effort */
  }
  if (!loaded) {
    m.FPDFPageObj_Destroy(imageObjPtr);
    return 0;
  }
  return imageObjPtr;
}

/** Embed `jpegBytes` as-is (see createJpegImageObject), filling the rect. */
export function embedJpegImageOnPage(
  m: WrappedPdfiumModule,
  docPtr: number,
  pagePtr: number,
  jpegBytes: Uint8Array,
  pdfX: number,
  pdfY: number,
  drawWidth: number,
  drawHeight: number,
): number {
  const imageObjPtr = createJpegImageObject(m, docPtr, jpegBytes);
  if (!imageObjPtr) return 0;

  if (
    !setImageObjectMatrix(
      m,
      imageObjPtr,
      rectMatrix(pdfX, pdfY, drawWidth, drawHeight),
    )
  ) {
    m.FPDFPageObj_Destroy(imageObjPtr);
    return 0;
  }

  m.FPDFPage_InsertObject(pagePtr, imageObjPtr);
  return imageObjPtr;
}

/**
 * Draw a simple light-grey rectangle as a placeholder for annotations
 * that could not be rendered.
 */
export function drawPlaceholderRect(
  m: WrappedPdfiumModule,
  pagePtr: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const pathPtr = m.FPDFPageObj_CreateNewPath(x, y);
  if (!pathPtr) return;

  m.FPDFPath_LineTo(pathPtr, x + width, y);
  m.FPDFPath_LineTo(pathPtr, x + width, y + height);
  m.FPDFPath_LineTo(pathPtr, x, y + height);
  m.FPDFPath_Close(pathPtr);

  m.FPDFPageObj_SetFillColor(pathPtr, 230, 230, 230, 150);
  m.FPDFPageObj_SetStrokeColor(pathPtr, 128, 128, 128, 255);
  m.FPDFPageObj_SetStrokeWidth(pathPtr, 1);

  // fillMode 1 = alternate fill, stroke = true
  m.FPDFPath_SetDrawMode(pathPtr, 1, true);

  m.FPDFPage_InsertObject(pagePtr, pathPtr);
}

/**
 * Decode an image data URL (e.g. `data:image/png;base64,...`) to raw RGBA
 * pixel data via a canvas.
 */
export function decodeImageDataUrl(
  dataUrl: string,
): Promise<DecodedImage | null> {
  return decodeImageElement(dataUrl);
}

/**
 * Decode an image Blob to RGBA pixels, upright per any EXIF orientation; null
 * when it cannot be decoded. createImageBitmap decodes off the main thread; the
 * <img> path covers environments whose createImageBitmap lacks a codec.
 */
export async function decodeBlobToRgba(
  blob: Blob,
): Promise<DecodedImage | null> {
  if (
    typeof createImageBitmap === "function" &&
    typeof OffscreenCanvas !== "undefined"
  ) {
    try {
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: "from-image",
      });
      try {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0);
          const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
          return {
            rgba: new Uint8Array(imageData.data.buffer),
            width: bitmap.width,
            height: bitmap.height,
          };
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to the <img> decode.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await decodeImageElement(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function decodeImageElement(src: string): Promise<DecodedImage | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        resolve({
          rgba: new Uint8Array(imageData.data.buffer),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
