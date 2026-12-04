import type { CommentAnnotation } from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import {
  annotationsByPage,
  holderKey,
  shownArea,
} from "@editor/tools/pdfTextEditor/pdfdoc/readLinks";
import type { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";

/**
 * Subtypes that take an element other than Annot (PDF/UA-1 7.18.4, 7.18.5),
 * or none: a popup shows its parent's text, a printer's mark is outside the
 * page's content, and a trap network is not allowed at all.
 */
const NOT_COMMENTS: ReadonlySet<string> = new Set([
  "Link",
  "Widget",
  "Popup",
  "PrinterMark",
  "TrapNet",
]);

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
  return annotationsByPage(pdf, (num, position) =>
    readComment(pdf, num, position, treeRoot),
  );
}

function readComment(
  pdf: RawPdf,
  num: number,
  position: number,
  treeRoot: number | null,
): CommentAnnotation | null {
  const body = pdf.objectBody(num);
  const subtype = body ? pdf.dictName(body, "Subtype") : null;
  if (!body || subtype === null || NOT_COMMENTS.has(subtype)) return null;
  const rect = shownArea(pdf, body);
  if (!rect) return null;
  const contents = pdf.resolve(body, "Contents");
  return {
    annotation: num,
    position,
    subtype,
    rect,
    contents: contents === null ? null : decodeTextString(contents.trim()),
    holder: holderKey(pdf, body, treeRoot),
  };
}
