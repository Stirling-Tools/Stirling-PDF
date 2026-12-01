import {
  PDFAcroSignature,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRef,
  PDFWidgetAnnotation,
} from "@cantoo/pdf-lib";

export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EmptySignatureField {
  name: string;
  pageIndex: number;
  box: PdfBox;
}

export interface SignatureLayout {
  emptyFields: EmptySignatureField[];
  cropBoxes: PdfBox[];
  /** Each page's /Rotate, normalised to 0, 90, 180 or 270. */
  rotations: number[];
}

/**
 * The unsigned, visible signature fields of a PDF in reading order (by page, then top to bottom,
 * then left to right) and every page's crop box, both in PDF user space. A field counts as signed
 * once it has a /V, matching what the cert-sign endpoint rejects.
 */
export async function readSignatureLayout(
  bytes: ArrayBuffer | Uint8Array,
): Promise<SignatureLayout> {
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
  });
  const pages = doc.getPages();
  const cropBoxes = pages.map((page) => page.getCropBox());
  const rotations = pages.map(
    (page) => ((page.getRotation().angle % 360) + 360) % 360,
  );

  const pageOfAnnotation = new Map<PDFRef, number>();
  pages.forEach((page, index) => {
    const annots = page.node.Annots();
    for (const entry of annots?.asArray() ?? []) {
      if (entry instanceof PDFRef) pageOfAnnotation.set(entry, index);
    }
  });
  const pageIndexOfRef = new Map(pages.map((page, index) => [page.ref, index]));

  const emptyFields: EmptySignatureField[] = [];
  for (const [field, fieldRef] of doc.catalog.getAcroForm()?.getAllFields() ??
    []) {
    if (!(field instanceof PDFAcroSignature)) continue;
    if (field.getInheritableAttribute(PDFName.of("V"))) continue;

    const widgetRef = firstWidgetRef(field.dict, fieldRef);
    const widgetDict = doc.context.lookupMaybe(widgetRef, PDFDict);
    if (!widgetDict || widgetDict.has(PDFName.of("V"))) continue;
    const rect = normalised(
      PDFWidgetAnnotation.fromDict(widgetDict).getRectangle(),
    );
    if (rect.width <= 0 || rect.height <= 0) continue;

    const pageRef = widgetDict.get(PDFName.of("P"));
    const pageIndex =
      pageOfAnnotation.get(widgetRef) ??
      (pageRef instanceof PDFRef ? pageIndexOfRef.get(pageRef) : undefined);
    if (pageIndex === undefined) continue;

    emptyFields.push({
      name: field.getFullyQualifiedName() ?? "",
      pageIndex,
      box: rect,
    });
  }

  emptyFields.sort(
    (a, b) =>
      a.pageIndex - b.pageIndex ||
      b.box.y + b.box.height - (a.box.y + a.box.height) ||
      a.box.x - b.box.x,
  );
  return { emptyFields, cropBoxes, rotations };
}

function normalised(rect: PdfBox): PdfBox {
  return {
    x: Math.min(rect.x, rect.x + rect.width),
    y: Math.min(rect.y, rect.y + rect.height),
    width: Math.abs(rect.width),
    height: Math.abs(rect.height),
  };
}

function firstWidgetRef(fieldDict: PDFDict, fieldRef: PDFRef): PDFRef {
  const kids = fieldDict.lookupMaybe(PDFName.of("Kids"), PDFArray);
  const firstKid = kids?.get(0);
  return firstKid instanceof PDFRef ? firstKid : fieldRef;
}

/**
 * Converts a viewer stamp rectangle (origin top-left of the crop box, before page rotation, in
 * PDF points) into the PDF user-space box the cert-sign endpoint takes.
 */
export function viewerRectToPdfBox(rect: PdfBox, cropBox: PdfBox): PdfBox {
  return {
    x: cropBox.x + rect.x,
    y: cropBox.y + cropBox.height - rect.y - rect.height,
    width: rect.width,
    height: rect.height,
  };
}

/** Where on the page, as seen after rotation, a grid-placed signature box sits. */
export type StampPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

// Must match SignatureStampPlacement.java's DEFAULT_WIDTH, DEFAULT_HEIGHT and
// DEFAULT_MARGIN, so "bottom-right" is exactly the box the server picks by itself.
const STAMP_WIDTH = 200;
const STAMP_HEIGHT = 50;
const STAMP_MARGIN = 36;

/**
 * Where the box for `position` sits on the page as displayed (after /Rotate, origin at the visible
 * bottom-left), sized and inset as the server's default box (SignatureStampPlacement
 * .defaultRectangle).
 */
export function visibleStampRect(
  pageWidth: number,
  pageHeight: number,
  position: StampPosition,
): PdfBox {
  const width = Math.min(STAMP_WIDTH, pageWidth);
  const height = Math.min(STAMP_HEIGHT, pageHeight);
  const marginX = Math.min(STAMP_MARGIN, (pageWidth - width) / 2);
  const marginY = Math.min(STAMP_MARGIN, (pageHeight - height) / 2);
  const [row, column] = position.split("-") as [string, string?];
  const horizontal = position === "center" ? "center" : column;
  const vertical = position === "center" ? "middle" : row;
  const x =
    horizontal === "left"
      ? marginX
      : horizontal === "right"
        ? pageWidth - marginX - width
        : (pageWidth - width) / 2;
  const y =
    vertical === "bottom"
      ? marginY
      : vertical === "top"
        ? pageHeight - marginY - height
        : (pageHeight - height) / 2;
  return { x, y, width, height };
}

/** The page's size as displayed: width and height swap on a quarter turn. */
export function visiblePageSize(
  cropBox: PdfBox,
  rotation: number,
): { width: number; height: number } {
  const quarterTurned = rotation === 90 || rotation === 270;
  return quarterTurned
    ? { width: cropBox.height, height: cropBox.width }
    : { width: cropBox.width, height: cropBox.height };
}

/** The user-space box for a signature at `position` on a page, turned with the page's /Rotate. */
export function stampBoxAt(
  cropBox: PdfBox,
  rotation: number,
  position: StampPosition,
): PdfBox {
  const page = visiblePageSize(cropBox, rotation);
  const box = visibleStampRect(page.width, page.height, position);
  return toUserSpace(cropBox, rotation, box.x, box.y, box.width, box.height);
}

/** SignatureStampPlacement.toUserSpace: a box on the page as displayed into user space. */
function toUserSpace(
  cropBox: PdfBox,
  rotation: number,
  x: number,
  y: number,
  width: number,
  height: number,
): PdfBox {
  const left = cropBox.x;
  const bottom = cropBox.y;
  const right = cropBox.x + cropBox.width;
  const top = cropBox.y + cropBox.height;
  switch (rotation) {
    case 90:
      return {
        x: right - y - height,
        y: bottom + x,
        width: height,
        height: width,
      };
    case 180:
      return { x: right - x - width, y: top - y - height, width, height };
    case 270:
      return { x: left + y, y: top - x - width, width: height, height: width };
    default:
      return { x: left + x, y: bottom + y, width, height };
  }
}

/** The inverse of viewerRectToPdfBox. */
export function pdfBoxToViewerRect(box: PdfBox, cropBox: PdfBox): PdfBox {
  return {
    x: box.x - cropBox.x,
    y: cropBox.y + cropBox.height - box.y - box.height,
    width: box.width,
    height: box.height,
  };
}
