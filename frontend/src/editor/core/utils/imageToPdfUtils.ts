import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  getPdfiumModule,
  saveRawDocument,
} from "@editor/services/pdfiumService";
import {
  isJpegBytes,
  jpegColourProfileIsSrgb,
  jpegExifOrientation,
  readJpegFrame,
} from "@editor/utils/jpegHeader";
import {
  createJpegImageObject,
  createUnplacedBitmapImageObject,
  decodeBlobToRgba,
  setImageObjectMatrix,
  rectMatrix,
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

interface PageLayout {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

/** An image object not yet on a page, with its pixel size. */
interface UnplacedImage {
  imageObjPtr: number;
  width: number;
  height: number;
}

/**
 * Convert an image file to a PDF file using PDFium WASM.
 *
 * JPEGs that draw correctly as-is (see canEmbedJpegAsIs) and that PDFium can
 * parse are embedded as their original bytes, with no pixel decode. Everything
 * else is decoded and stored Flate-compressed.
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

    const docPtr = m.FPDF_CreateNewDocument();
    if (!docPtr) throw new Error("PDFium: failed to create document");

    try {
      // Loaded from the blob actually embedded: a reduced copy has its
      // orientation baked into the pixels and no EXIF left, so it can go as-is.
      const image = await loadUnplacedImage(m, docPtr, imageBlob);
      const layout = computeLayout(
        image.width,
        image.height,
        pageFormat,
        stretchToFit,
      );

      let unplacedPtr = image.imageObjPtr;
      const pagePtr = m.FPDFPage_New(
        docPtr,
        0,
        layout.pageWidth,
        layout.pageHeight,
      );
      try {
        if (!pagePtr) throw new Error("PDFium: failed to create page");
        const matrix = rectMatrix(
          layout.drawX,
          layout.drawY,
          layout.drawWidth,
          layout.drawHeight,
        );
        if (!setImageObjectMatrix(m, unplacedPtr, matrix)) {
          throw new Error("PDFium: failed to set image matrix");
        }
        m.FPDFPage_InsertObject(pagePtr, unplacedPtr);
        unplacedPtr = 0; // the page owns it now
        m.FPDFPage_GenerateContent(pagePtr);
      } finally {
        if (unplacedPtr) m.FPDFPageObj_Destroy(unplacedPtr);
        if (pagePtr) m.FPDF_ClosePage(pagePtr);
      }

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

async function loadUnplacedImage(
  m: WrappedPdfiumModule,
  docPtr: number,
  blob: Blob,
): Promise<UnplacedImage> {
  const magic = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  if (isJpegBytes(magic)) {
    const jpeg = loadJpegAsIs(
      m,
      docPtr,
      new Uint8Array(await blob.arrayBuffer()),
    );
    if (jpeg) return jpeg;
  }

  const decoded = await decodeBlobToRgba(blob);
  if (!decoded) throw new Error("Failed to decode image");
  const imageObjPtr = createUnplacedBitmapImageObject(m, docPtr, decoded);
  if (!imageObjPtr) throw new Error("PDFium: failed to create image object");
  return {
    imageObjPtr,
    width: decoded.width,
    height: decoded.height,
  };
}

/**
 * Whether a JPEG's stored bytes show as the browser would once placed. PDFium
 * tags an as-is JPEG DeviceRGB, dropping any ICC profile, and PDF cannot say
 * whether an Adobe CMYK JPEG is stored inverted. An EXIF-rotated JPEG could be
 * turned upright by its matrix, but tools that read the stored pixels (Extract
 * Images, the text editor's Replace Image) would then get them sideways.
 */
function canEmbedJpegAsIs(bytes: Uint8Array): boolean {
  const frame = readJpegFrame(bytes);
  return (
    frame !== null &&
    frame.components !== 4 &&
    jpegExifOrientation(bytes) === 1 &&
    jpegColourProfileIsSrgb(bytes)
  );
}

/** Null when the JPEG must be decoded instead. */
function loadJpegAsIs(
  m: WrappedPdfiumModule,
  docPtr: number,
  bytes: Uint8Array,
): UnplacedImage | null {
  if (!canEmbedJpegAsIs(bytes)) return null;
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
    return { imageObjPtr, width, height };
  } finally {
    m.pdfium.wasmExports.free(sizePtr);
  }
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
