import type {
  CommentAnnotation,
  CommentPopup,
} from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import type { ReadOnlyReason } from "@editor/tools/pdfTextEditor/model/PageStructure";

/** A change to one of the page's comments, for the save (see AnnotationEdit). */
export interface CommentEdit {
  comment: CommentAnnotation;
  /** True when the save gives it an Annot element of its own. */
  newAnnot: boolean;
  /** The /Contents to save, null for none; absent leaves the file's. */
  contents?: string | null;
  popup?: PopupEdit;
}

/** A change to a comment's popup, which the save writes after the comment's. */
export interface PopupEdit {
  annotation: number;
  /** True when the save gives it to the element holding its comment. */
  joins: boolean;
  /** The /Contents to save, its comment's description, null for none; absent leaves the file's. */
  contents?: string | null;
}

/**
 * The page's comments and the session's unsaved changes to them: which the
 * session gives an Annot element, and the description each is read by.
 * Tagging a comment covers its popup where the save tags popups: the popup
 * joins the comment's element and carries its description.
 */
export class PageComments {
  private readonly comments: ReadonlyMap<number, CommentAnnotation>;
  private readonly tagged = new Set<number>();
  private readonly contentsEdits = new Map<number, string | null>();

  /** `tagsPopups` is read on each call, as the file's PDF/UA claim can change. */
  constructor(
    comments: readonly CommentAnnotation[],
    private readonly readOnly: ReadOnlyReason | null,
    private readonly tagsPopups: () => boolean = () => true,
  ) {
    this.comments = new Map(comments.map((c) => [c.annotation, c]));
  }

  all(): CommentAnnotation[] {
    return [...this.comments.values()];
  }

  /**
   * True when the comment needs no tagging: an element holds it and any
   * popup the save tags, the file's or one the session gives them.
   */
  held(annotation: number): boolean {
    return this.tagged.has(annotation) || this.fileHeld(this.known(annotation));
  }

  /**
   * Give the comment an Annot element of its own, or take it back with
   * false. Throws for a page whose save cannot write it, a comment the page
   * does not have, and, tagging, one the file already holds.
   */
  setTagged(annotation: number, tagged: boolean): void {
    const comment = this.editable(annotation);
    if (!tagged) {
      this.tagged.delete(annotation);
      return;
    }
    if (this.fileHeld(comment)) {
      throw new Error(`Comment ${annotation} already has an element`);
    }
    this.tagged.add(annotation);
  }

  /** The comment's /Contents as it will be saved: the session's, else the file's. Throws for an unknown comment. */
  contents(annotation: number): string | null {
    if (this.contentsEdits.has(annotation)) {
      return this.contentsEdits.get(annotation)!;
    }
    return this.known(annotation).contents;
  }

  /** Set or, with null, remove the comment's /Contents. Throws as setTagged does, bar the holder. */
  setContents(annotation: number, contents: string | null): void {
    const comment = this.editable(annotation);
    if (contents === comment.contents) this.contentsEdits.delete(annotation);
    else this.contentsEdits.set(annotation, contents);
  }

  edits(): CommentEdit[] {
    return this.all().flatMap((comment) => {
      const tagged = this.tagged.has(comment.annotation);
      const described = this.contentsEdits.has(comment.annotation);
      if (!tagged && !described) return [];
      const popup = this.popupEdit(comment, tagged);
      return [
        {
          comment,
          newAnnot: tagged && comment.holder === null,
          ...(described && {
            contents: this.contentsEdits.get(comment.annotation)!,
          }),
          ...(popup && { popup }),
        },
      ];
    });
  }

  /** A popup the comment's edit leaves in the tree carries the comment's description. */
  private popupEdit(
    comment: CommentAnnotation,
    tagged: boolean,
  ): PopupEdit | null {
    const popup = this.taggedPopup(comment);
    if (!popup) return null;
    const joins = tagged && popup.holder === null;
    if (!joins && popup.holder === null) return null;
    const contents = this.popupContents(comment, popup);
    if (!joins && contents === undefined) return null;
    return {
      annotation: popup.annotation,
      joins,
      ...(contents !== undefined && { contents }),
    };
  }

  /**
   * The comment's description for its popup; undefined when the popup has it.
   * A blank one only where the session sets it, as a popup's own text is
   * better than none for a comment the file leaves undescribed.
   */
  private popupContents(
    comment: CommentAnnotation,
    popup: CommentPopup,
  ): string | null | undefined {
    const description = this.contents(comment.annotation);
    if (!description?.trim() && !this.contentsEdits.has(comment.annotation)) {
      return undefined;
    }
    return description === popup.contents ? undefined : description;
  }

  /** True when the file holds the comment and any popup the save tags, the popup with the comment's description if it has one. */
  private fileHeld(comment: CommentAnnotation): boolean {
    if (comment.holder === null) return false;
    const popup = this.taggedPopup(comment);
    if (popup === null) return true;
    return (
      popup.holder !== null &&
      (!!popup.contents?.trim() || !comment.contents?.trim())
    );
  }

  private taggedPopup(comment: CommentAnnotation): CommentPopup | null {
    return this.tagsPopups() ? comment.popup : null;
  }

  private editable(annotation: number): CommentAnnotation {
    if (this.readOnly) throw new Error(`The page is ${this.readOnly}`);
    return this.known(annotation);
  }

  private known(annotation: number): CommentAnnotation {
    const comment = this.comments.get(annotation);
    if (!comment) throw new Error(`No comment ${annotation} on the page`);
    return comment;
  }
}
