import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";

/**
 * Set or, with null, remove the /Contents of comment `annotation`: the
 * description a screen reader announces it by. Touches no page content; the
 * save pass writes it.
 */
export class SetCommentContentsCommand implements Command {
  readonly type = "set-comment-contents";
  private readonly pageIndex: number;
  private readonly annotation: number;
  private readonly contents: string | null;
  /** The /Contents before the first apply. */
  private previous: string | null | undefined;

  constructor(opts: {
    pageIndex: number;
    annotation: number;
    contents: string | null;
  }) {
    this.pageIndex = opts.pageIndex;
    this.annotation = opts.annotation;
    this.contents = opts.contents;
  }

  apply(doc: EditorDocument): void {
    const structure = doc.structure(this.pageIndex);
    const comments = structure.comments;
    const known = comments.all().some((c) => c.annotation === this.annotation);
    if (structure.readOnly || !known) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotDescribeComment",
            "This comment's description can't be changed.",
          ),
        ),
      );
    }
    if (this.previous === undefined) {
      this.previous = comments.contents(this.annotation);
    }
    comments.setContents(this.annotation, this.contents);
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    if (this.previous === undefined) return;
    doc
      .structure(this.pageIndex)
      .comments.setContents(this.annotation, this.previous);
    doc.page(this.pageIndex).bumpRevision();
  }

  /** Keystrokes in one comment's description collapse into one undo step. */
  coalesceKey(): string {
    return `set-comment-contents:${this.pageIndex}:${this.annotation}`;
  }
}
