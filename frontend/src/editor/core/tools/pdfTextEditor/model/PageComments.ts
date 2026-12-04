import type { CommentAnnotation } from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import type { ReadOnlyReason } from "@editor/tools/pdfTextEditor/model/PageStructure";

/** A change to one of the page's comments, for the save (see AnnotationEdit). */
export interface CommentEdit {
  comment: CommentAnnotation;
  /** True when the save gives it an Annot element of its own. */
  newAnnot: boolean;
  /** The /Contents to save, null for none; absent leaves the file's. */
  contents?: string | null;
}

/**
 * The page's comments and the session's unsaved changes to them: which the
 * session gives an Annot element, and the description each is read by.
 */
export class PageComments {
  private readonly comments: ReadonlyMap<number, CommentAnnotation>;
  private readonly tagged = new Set<number>();
  private readonly contentsEdits = new Map<number, string | null>();

  constructor(
    comments: readonly CommentAnnotation[],
    private readonly readOnly: ReadOnlyReason | null,
  ) {
    this.comments = new Map(comments.map((c) => [c.annotation, c]));
  }

  all(): CommentAnnotation[] {
    return [...this.comments.values()];
  }

  /** True when an element holds the comment: the file's, or an Annot the session gives it. */
  held(annotation: number): boolean {
    return (
      this.known(annotation).holder !== null || this.tagged.has(annotation)
    );
  }

  /**
   * Give the comment an Annot element of its own, or take it back with
   * false. Throws for a page whose save cannot write it, a comment the page
   * does not have, and one the file already gives an element.
   */
  setTagged(annotation: number, tagged: boolean): void {
    if (this.editable(annotation).holder !== null) {
      throw new Error(`Comment ${annotation} already has an element`);
    }
    if (tagged) this.tagged.add(annotation);
    else this.tagged.delete(annotation);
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
      const newAnnot = this.tagged.has(comment.annotation);
      const described = this.contentsEdits.has(comment.annotation);
      if (!newAnnot && !described) return [];
      return [
        {
          comment,
          newAnnot,
          ...(described && {
            contents: this.contentsEdits.get(comment.annotation)!,
          }),
        },
      ];
    });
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
