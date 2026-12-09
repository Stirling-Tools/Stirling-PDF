import type {
  CommentAnnotation,
  CommentPopup,
} from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import {
  annotationsByPage,
  holderKey,
  shownArea,
} from "@editor/tools/pdfTextEditor/pdfdoc/readLinks";
import type { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";

/**
 * Subtypes that take an element other than Annot (PDF/UA-1 7.18.4, 7.18.5),
 * or none of their own: a popup goes with its parent, a printer's mark is
 * outside the page's content, and a trap network is not allowed at all.
 */
const NOT_COMMENTS: ReadonlySet<string> = new Set([
  "Link",
  "Widget",
  "Popup",
  "PrinterMark",
  "TrapNet",
]);

type ReadComment = Omit<CommentAnnotation, "popup"> & {
  popupNum: number | null;
};

/**
 * The annotations of each page, by page index, that the save can give an
 * Annot element (see CommentAnnotation): those the page's /Annots references
 * and a reader shows. `treeRoot` resolves the element each is given to; null
 * for a file with no structure tree. Pages with none are left out.
 */
export function readComments(
  pdf: RawPdf,
  treeRoot: number | null,
): Map<number, CommentAnnotation[]> {
  const popups = annotationsByPage(pdf, (num) => readPopup(pdf, num, treeRoot));
  const comments = annotationsByPage(pdf, (num, position) =>
    readComment(pdf, num, position, treeRoot),
  );
  return new Map(
    [...comments].map(([pageIndex, page]) => {
      const shown = popups.get(pageIndex) ?? [];
      return [
        pageIndex,
        page.map(({ popupNum, ...comment }) => ({
          ...comment,
          popup: shown.find((p) => p.annotation === popupNum) ?? null,
        })),
      ];
    }),
  );
}

function readComment(
  pdf: RawPdf,
  num: number,
  position: number,
  treeRoot: number | null,
): ReadComment | null {
  const body = pdf.objectBody(num);
  const subtype = body ? pdf.dictName(body, "Subtype") : null;
  if (!body || subtype === null || NOT_COMMENTS.has(subtype)) return null;
  const rect = shownArea(pdf, body);
  if (!rect) return null;
  return {
    annotation: num,
    position,
    subtype,
    rect,
    contents: contentsOf(pdf, body),
    holder: holderKey(pdf, body, treeRoot),
    popupNum: pdf.dictRef(body, "Popup"),
  };
}

function readPopup(
  pdf: RawPdf,
  num: number,
  treeRoot: number | null,
): CommentPopup | null {
  const body = pdf.objectBody(num);
  if (!body || pdf.dictName(body, "Subtype") !== "Popup") return null;
  if (!shownArea(pdf, body)) return null;
  return {
    annotation: num,
    contents: contentsOf(pdf, body),
    holder: holderKey(pdf, body, treeRoot),
  };
}

function contentsOf(pdf: RawPdf, body: string): string | null {
  const contents = pdf.resolve(body, "Contents");
  return contents === null ? null : decodeTextString(contents.trim());
}
