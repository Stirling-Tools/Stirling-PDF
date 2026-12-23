import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  getPdfiumModule,
  saveRawDocument,
} from "@editor/services/pdfiumService";
import { jpegExifOrientation } from "@editor/utils/jpegOrientation";
import {
  createBitmapImageObject,
  createJpegImageObject,
  type DecodedImage,
} from "@editor/utils/pdfiumBitmapUtils";

export interface ImageToPdfOptions {
  imageResolution?: "full" | "reduced";
  pageFormat?: "keep" | "A4" | "letter";
  stretchToFit?: boolean;
}

// Standard page sizes in PDF points (72 dpi)
const PAGE_SIZES = {
  A4: [595.276, 841.89] as [number, number],
  Letter: [612, 792] as [number, number],
};

type Matrix = [number, number, number, number, number, number];

/**
 * Unit-square image matrices [a b c d e f] that draw a JPEG's stored pixels the
 * way its EXIF orientation (1-8) says to show them. Passthrough JPEGs keep their
 * unrotated pixels and PDF ignores EXIF, so the placement does the rotating.
 */
const EXIF_ORIENTATION_MATRICES: Record<number, Matrix> = {
  1: [1, 0, 0, 1, 0, 0],
  2: [-1, 0, 0, 1, 1, 0],
  3: [-1, 0, 0, -1, 1, 1],
  4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1],
  6: [0, -1, 1, 0, 0, 1],
  7: [0, 1, 1, 0, 0, 0],
  8: [0, 1, -1, 0, 1, 0],
};

interface PageLayout {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

/**
 * Convert an image file to a PDF file using PDFium WASM.
 *
 * JPEGs are embedded as their original bytes, so no pixels are decoded. Other
 * formats are decoded and stored Flate-compressed.
 */
export async function convertImageToPdf(
  imageFile: File,
  options: ImageToPdfOptions = {},
): Promise<File> {
  const {
    imageResolution = "full",
    pageFormat = "A4",
    stretchToFit = false,
  } = options;

  try {
    const m = await getPdfiumModule();

    let imageBlob: Blob = imageFile;
    if (imageResolution === "reduced") {
      imageBlob = await reduceImageResolution(imageFile, 1200);
    }
    // Read from the blob actually embedded: a reduced copy has its orientation
    // baked into the pixels and no EXIF left.
    const imageBytes = new Uint8Array(await imageBlob.arrayBuffer());

    const docPtr = m.FPDF_CreateNewDocument();
    if (!docPtr) throw new Error("PDFium: failed to create document");

    try {
      const jpeg = loadJpeg(m, docPtr, imageBytes);
      const decoded = jpeg ? null : await decodeImageToRgba(imageBlob);
      if (!jpeg && !decoded) {
        throw new Error("Failed to decode image");
      }
      const shown = jpeg ?? decoded!;
      const layout = computeLayout(
        shown.width,
        shown.height,
        pageFormat,
        stretchToFit,
      );

      const pagePtr = m.FPDFPage_New(
        docPtr,
        0,
        layout.pageWidth,
        layout.pageHeight,
      );
      if (!pagePtr) {
        if (jpeg) m.FPDFPageObj_Destroy(jpeg.imageObjPtr);
        throw new Error("PDFium: failed to create page");
      }

      let imageObjPtr: number | null;
      if (jpeg) {
        imageObjPtr = jpeg.imageObjPtr;
        if (
          !m.FPDFImageObj_SetMatrix(
            imageObjPtr,
            ...placementMatrix(jpeg.orientation, layout),
          )
        ) {
          m.FPDFPageObj_Destroy(imageObjPtr);
          imageObjPtr = null;
        }
      } else {
        imageObjPtr = createBitmapImageObject(
          m,
          docPtr,
          pagePtr,
          decoded!,
          layout.drawX,
          layout.drawY,
          layout.drawWidth,
          layout.drawHeight,
        );
      }
      if (!imageObjPtr) {
        m.FPDF_ClosePage(pagePtr);
        throw new Error("PDFium: failed to create image object");
      }

      m.FPDFPage_InsertObject(pagePtr, imageObjPtr);
      m.FPDFPage_GenerateContent(pagePtr);
      m.FPDF_ClosePage(pagePtr);

      const pdfBytes = await saveRawDocument(docPtr);
      const pdfFilename = imageFile.name.replace(/\.[^.]+$/, ".pdf");

      return new File([pdfBytes], pdfFilename, { type: "application/pdf" });
    } finally {
      m.FPDF_CloseDocument(docPtr);
    }
  } catch (error) {
    console.error("Error converting image to PDF:", error);
    throw new Error(
      `Failed to convert image to PDF: ${error instanceof Error ? error.message : "Unknown error"}`,
      {
        cause: error,
      },
    );
  }
}

/**
 * Load JPEG bytes as an unplaced image object, with the size as displayed after
 * EXIF orientation. Null when the bytes are not a JPEG PDFium can embed, so the
 * caller decodes them instead.
 */
function loadJpeg(
  m: WrappedPdfiumModule,
  docPtr: number,
  bytes: Uint8Array,
): {
  imageObjPtr: number;
  width: number;
  height: number;
  orientation: number;
} | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;

  const imageObjPtr = createJpegImageObject(m, docPtr, bytes);
  if (!imageObjPtr) return null;

  const sizePtr = m.pdfium.wasmExports.malloc(8);
  try {
    const sized = m.FPDFImageObj_GetImagePixelSize(
      imageObjPtr,
      sizePtr,
      sizePtr + 4,
    );
    const width = m.pdfium.getValue(sizePtr, "i32");
    const height = m.pdfium.getValue(sizePtr + 4, "i32");
    // PDFium accepts a JPEG whose header it cannot parse and reports 0x0.
    if (!sized || width <= 0 || height <= 0) {
      m.FPDFPageObj_Destroy(imageObjPtr);
      return null;
    }
    const orientation = jpegExifOrientation(bytes);
    const swapsAxes = orientation >= 5;
    return {
      imageObjPtr,
      width: swapsAxes ? height : width,
      height: swapsAxes ? width : height,
      orientation,
    };
  } finally {
    m.pdfium.wasmExports.free(sizePtr);
  }
}

function placementMatrix(orientation: number, layout: PageLayout): Matrix {
  const [a, b, c, d, e, f] =
    EXIF_ORIENTATION_MATRICES[orientation] ?? EXIF_ORIENTATION_MATRICES[1];
  const { drawX, drawY, drawWidth: w, drawHeight: h } = layout;
  return [a * w, b * h, c * w, d * h, e * w + drawX, f * h + drawY];
}

function computeLayout(
  imageWidth: number,
  imageHeight: number,
  pageFormat: NonNullable<ImageToPdfOptions["pageFormat"]>,
  stretchToFit: boolean,
): PageLayout {
  let pageWidth: number;
  let pageHeight: number;

  if (pageFormat === "keep") {
    pageWidth = imageWidth;
    pageHeight = imageHeight;
  } else if (pageFormat === "letter") {
    [pageWidth, pageHeight] = PAGE_SIZES.Letter;
  } else {
    [pageWidth, pageHeight] = PAGE_SIZES.A4;
  }

  // Adjust orientation to match image
  if (pageFormat !== "keep") {
    const imageIsLandscape = imageWidth > imageHeight;
    const pageIsLandscape = pageWidth > pageHeight;
    if (imageIsLandscape !== pageIsLandscape) {
      [pageWidth, pageHeight] = [pageHeight, pageWidth];
    }
  }

  if (stretchToFit || pageFormat === "keep") {
    return {
      pageWidth,
      pageHeight,
      drawX: 0,
      drawY: 0,
      drawWidth: pageWidth,
      drawHeight: pageHeight,
    };
  }

  const imageAspectRatio = imageWidth / imageHeight;
  const pageAspectRatio = pageWidth / pageHeight;
  if (imageAspectRatio > pageAspectRatio) {
    const drawHeight = pageWidth / imageAspectRatio;
    return {
      pageWidth,
      pageHeight,
      drawX: 0,
      drawY: (pageHeight - drawHeight) / 2,
      drawWidth: pageWidth,
      drawHeight,
    };
  }
  const drawWidth = pageHeight * imageAspectRatio;
  return {
    pageWidth,
    pageHeight,
    drawX: (pageWidth - drawWidth) / 2,
    drawY: 0,
    drawWidth,
    drawHeight: pageHeight,
  };
}

/**
 * Decode an image Blob to RGBA pixels, upright per any EXIF orientation.
 * createImageBitmap decodes off the main thread; the <img> path covers
 * environments whose createImageBitmap lacks a codec.
 */
async function decodeImageToRgba(
  imageBlob: Blob,
): Promise<DecodedImage | null> {
  if (
    typeof createImageBitmap === "function" &&
    typeof OffscreenCanvas !== "undefined"
  ) {
    try {
      const bitmap = await createImageBitmap(imageBlob, {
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
  return decodeImageElementToRgba(imageBlob);
}

function decodeImageElementToRgba(
  imageBlob: Blob,
): Promise<DecodedImage | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(imageBlob);

    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve({
          rgba: new Uint8Array(imageData.data.buffer),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };

    img.src = url;
  });
}

/**
 * Reduce image resolution to a maximum dimension
 */
async function reduceImageResolution(
  imageFile: File,
  maxDimension: number,
): Promise<File> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(imageFile);

    img.onload = () => {
      try {
        const { width, height } = img;

        if (width <= maxDimension && height <= maxDimension) {
          URL.revokeObjectURL(url);
          resolve(imageFile);
          return;
        }

        let newWidth: number;
        let newHeight: number;

        if (width > height) {
          newWidth = maxDimension;
          newHeight = (height / width) * maxDimension;
        } else {
          newHeight = maxDimension;
          newWidth = (width / height) * maxDimension;
        }

        const canvas = document.createElement("canvas");
        canvas.width = newWidth;
        canvas.height = newHeight;

        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Failed to get canvas context");
        ctx.drawImage(img, 0, 0, newWidth, newHeight);

        const outputType = imageFile.type.startsWith("image/")
          ? imageFile.type
          : "image/jpeg";

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("Failed to convert canvas to blob"));
              return;
            }
            const reducedFile = new File([blob], imageFile.name, {
              type: outputType,
            });
            URL.revokeObjectURL(url);
            resolve(reducedFile);
          },
          outputType,
          0.9,
        );
      } catch (error) {
        URL.revokeObjectURL(url);
        reject(error);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image"));
    };

    img.src = url;
  });
}

/**
 * Check if a file is an image
 */
export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}
