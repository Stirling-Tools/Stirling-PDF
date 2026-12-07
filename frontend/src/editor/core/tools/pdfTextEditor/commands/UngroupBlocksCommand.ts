import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import type {
  EditorDocument,
  SessionGroup,
} from "@editor/tools/pdfTextEditor/model/EditorDocument";

/** Drop a group GroupBlocksCommand made, its blocks read where they stand again. */
export class UngroupBlocksCommand implements Command {
  readonly type = "ungroup-blocks";
  private readonly key: string;
  private dropped: SessionGroup | null = null;

  constructor(opts: { key: string }) {
    this.key = opts.key;
  }

  apply(doc: EditorDocument): void {
    this.dropped = doc.ungroup(this.key);
  }

  revert(doc: EditorDocument): void {
    if (this.dropped) doc.restoreGroup(this.key, this.dropped);
    this.dropped = null;
  }
}
