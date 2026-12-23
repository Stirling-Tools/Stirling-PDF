/** An annotation the canvas draws outside the editable page objects: text the editor cannot edit, or a comment to tag. */

/** PDFium FPDF_ANNOTATION_SUBTYPE values the editor cares about. */
export const ANNOT_SUBTYPE_LINK = 2;
export const ANNOT_SUBTYPE_FREETEXT = 3;
export const ANNOT_SUBTYPE_STAMP = 13;
export const ANNOT_SUBTYPE_POPUP = 16;
export const ANNOT_SUBTYPE_WIDGET = 20;
export const ANNOT_SUBTYPE_PRINTERMARK = 22;
export const ANNOT_SUBTYPE_TRAPNET = 23;
export const ANNOT_SUBTYPE_XFAWIDGET = 27;

/**
 * "comment" is any other annotation readComments reads, such as a note,
 * highlight or drawing: it carries no text to explain, so only the review
 * outlines it.
 */
export type AnnotationKind = "freetext" | "widget" | "stamp" | "comment";

/**
 * Subtypes that are no AnnotationBox: a link's text is page text, and the
 * rest take no element (see readComments).
 */
const NOT_BOXES: ReadonlySet<number> = new Set([
  0, // FPDF_ANNOT_UNKNOWN
  ANNOT_SUBTYPE_LINK,
  ANNOT_SUBTYPE_POPUP,
  ANNOT_SUBTYPE_PRINTERMARK,
  ANNOT_SUBTYPE_TRAPNET,
  ANNOT_SUBTYPE_XFAWIDGET,
]);

export interface AnnotationBox {
  id: string;
  kind: AnnotationKind;
  /** Its index in the page's /Annots, which is how PDFium numbers annotations. */
  index: number;
  /** Raw PDF page-space rect (y-up), pre-DisplayTransform. */
  rect: { x: number; y: number; width: number; height: number };
}

export function annotationKindFor(subtype: number): AnnotationKind | null {
  if (subtype === ANNOT_SUBTYPE_FREETEXT) return "freetext";
  if (subtype === ANNOT_SUBTYPE_WIDGET) return "widget";
  if (subtype === ANNOT_SUBTYPE_STAMP) return "stamp";
  return NOT_BOXES.has(subtype) ? null : "comment";
}

/** True for a box readComments reads as a comment, which takes an Annot element. */
export function isCommentBox(box: Pick<AnnotationBox, "kind">): boolean {
  return box.kind !== "widget";
}
