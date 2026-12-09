import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { CommentAnnotation } from "@editor/tools/pdfTextEditor/model/CommentAnnotation";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

/**
 * Tag comment `annotation`: an Annot element of its own where the file gives
 * it none, with its popup in it (see PageComments), and with `contents` the
 * description a screen reader announces it by, in one step. Touches no page
 * content; the save pass writes it.
 */
export class TagCommentCommand implements Command {
  readonly type = "tag-comment";
  private readonly pageIndex: number;
  private readonly annotation: number;
  private readonly contents: string | undefined;
  /** The /Contents before the first apply, when this command sets one. */
  private previous: string | null | undefined;

  constructor(opts: {
    pageIndex: number;
    annotation: number;
    contents?: string;
  }) {
    this.pageIndex = opts.pageIndex;
    this.annotation = opts.annotation;
    this.contents = opts.contents;
  }

  apply(doc: EditorDocument): void {
    const comments = doc.structure(this.pageIndex).comments;
    const taggable = taggableComments(doc, this.pageIndex).some(
      (c) => c.annotation === this.annotation,
    );
    if (!taggable) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotTagComment",
            "This comment can't be tagged.",
          ),
        ),
      );
    }
    comments.setTagged(this.annotation, true);
    if (this.contents !== undefined) {
      if (this.previous === undefined) {
        this.previous = comments.contents(this.annotation);
      }
      comments.setContents(this.annotation, this.contents);
    }
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    const comments = doc.structure(this.pageIndex).comments;
    if (this.previous !== undefined) {
      comments.setContents(this.annotation, this.previous);
    }
    comments.setTagged(this.annotation, false);
    doc.page(this.pageIndex).bumpRevision();
  }

  describe(): string {
    return i18n.t("pdfTextEditor.commands.tagComment", "Tag comment");
  }
}

/** The page's comments TagCommentCommand can tag: those still to tag (see PageComments.held), on a page whose save can write them. */
export function taggableComments(
  doc: EditorDocument,
  pageIndex: number,
): CommentAnnotation[] {
  const structure = doc.structure(pageIndex);
  if (structure.readOnly) return [];
  const comments = structure.comments;
  return comments.all().filter((c) => !comments.held(c.annotation));
}
