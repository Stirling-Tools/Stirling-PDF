import type { PageRect } from "@editor/tools/pdfTextEditor/types";

/**
 * An annotation PDF/UA-1 7.18.1 wants in an Annot element, as the save
 * addresses it: any a reader shows but a link or widget, which take a Link
 * or Form element, and a popup, printer's mark or trap network, which take
 * none. Mostly comments in the broad sense: notes, stamps, highlights and
 * drawings.
 */
export interface CommentAnnotation {
  /** Its object number, which the save gives it an Annot element by. */
  annotation: number;
  /** Its index in the page's /Annots: the AnnotationBox.index PDFium reads it at. */
  position: number;
  /** Its /Subtype, such as Text, FreeText, Stamp or Highlight. */
  subtype: string;
  /** Its /Rect, in page space (y-up). */
  rect: PageRect;
  /** Its /Contents as the file has it; null when it has none. */
  contents: string | null;
  /** The key of the element the file gives it to; null when none. */
  holder: string | null;
}
