import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  isCommentBox,
  type AnnotationBox,
} from "@editor/tools/pdfTextEditor/model/AnnotationBox";
import type {
  PageStructure,
  ReadOnlyReason,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import type { HolderType } from "@editor/tools/pdfTextEditor/pdfdoc/passes/applyAnnotationEdits";

/** Why an annotation's accessibility can't be changed; "unknown" for one the save can't address. */
export type AnnotationBlocker = ReadOnlyReason | "unknown";

/** What can be said and done about one form field's or comment's accessibility. */
export type AnnotationAccessibility =
  | { kind: "blocked"; blocker: AnnotationBlocker }
  | {
      kind: "editable";
      /** The element it takes: a Form for a form field, an Annot for a comment. */
      holder: HolderType;
      /** Its object number. */
      annotation: number;
      /** True when an element holds it: the file's, or one the session gives it. */
      tagged: boolean;
      /** What a screen reader announces it by, as it will be saved: its field's /TU, or its /Contents. */
      description: string | null;
    };

const UNKNOWN: AnnotationAccessibility = {
  kind: "blocked",
  blocker: "unknown",
};

/** The accessibility of the annotation `box` outlines on page `pageIndex`. */
export function annotationAccessibility(
  doc: EditorDocument,
  pageIndex: number,
  box: Pick<AnnotationBox, "kind" | "index">,
): AnnotationAccessibility {
  const structure = doc.structure(pageIndex);
  if (structure.readOnly) {
    return { kind: "blocked", blocker: structure.readOnly };
  }
  return isCommentBox(box)
    ? commentAccessibility(structure, box.index)
    : formFieldAccessibility(structure, box.index);
}

function formFieldAccessibility(
  structure: PageStructure,
  position: number,
): AnnotationAccessibility {
  const fields = structure.formFields;
  const widget = fields.all().find((w) => w.position === position);
  if (!widget) return UNKNOWN;
  return {
    kind: "editable",
    holder: "Form",
    annotation: widget.annotation,
    tagged: fields.held(widget.annotation),
    description: fields.tooltip(widget.annotation),
  };
}

function commentAccessibility(
  structure: PageStructure,
  position: number,
): AnnotationAccessibility {
  const comments = structure.comments;
  const comment = comments.all().find((c) => c.position === position);
  if (!comment) return UNKNOWN;
  return {
    kind: "editable",
    holder: "Annot",
    annotation: comment.annotation,
    tagged: comments.held(comment.annotation),
    description: comments.contents(comment.annotation),
  };
}
