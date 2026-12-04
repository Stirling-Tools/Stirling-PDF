import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import type {
  BlockRetag,
  EditorDocument,
} from "@editor/tools/pdfTextEditor/model/EditorDocument";

/**
 * Put back the file's table `key` that UntagTableCommand untagged, dropping
 * the session's retags of what were its cells while it is back.
 */
export class RestoreTableCommand implements Command {
  readonly type = "restore-table";
  private readonly pageIndex: number;
  private readonly key: string;
  private dropped: Map<string, BlockRetag> = new Map();

  constructor(opts: { pageIndex: number; key: string }) {
    this.pageIndex = opts.pageIndex;
    this.key = opts.key;
  }

  apply(doc: EditorDocument): void {
    this.dropped = doc.setFileTableUntagged(this.key, false);
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    doc.setFileTableUntagged(this.key, true);
    doc.restoreRetags(this.dropped);
    doc.page(this.pageIndex).bumpRevision();
  }
}
