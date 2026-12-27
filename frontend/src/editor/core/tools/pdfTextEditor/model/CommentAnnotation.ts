import type { PageRect } from "@editor/tools/pdfTextEditor/types";

/**
 * An annotation PDF/UA-1 7.18.1 wants in an Annot element, as the save
 * addresses it: any a reader shows but a link or widget, which take a Link
 * or Form element, a printer's mark or trap network, which take none, and a
 * popup, which goes with the comment it opens. Mostly comments in the broad
 * sense: notes, stamps, highlights and drawings.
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
  /** The popup its /Popup names, when the page's /Annots has it and a reader shows it; else null. */
  popup: CommentPopup | null;
}

/**
 * A comment's popup. PDF/UA-1 7.18.1 wants it in an Annot with a /Contents
 * like any other annotation; PDF/UA-2 8.9.2.4.9 wants it out of the tree.
 */
export interface CommentPopup {
  annotation: number;
  /** Its /Contents as the file has it; null when it has none. */
  contents: string | null;
  /** The key of the element the file gives it to; null when none. */
  holder: string | null;
}
