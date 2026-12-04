import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { CellTag } from "@editor/tools/pdfTextEditor/model/tableTags";

/**
 * Set the tags of cells of the table holding the content `mcid` marks, by
 * cell key. Held on the document, or on the page for a table the session
 * tagged, and written by the save as the cells' /S and /Scope: the content
 * keeps its marks, so the page is not regenerated.
 */
export class SetTableCellsCommand implements Command {
  readonly type = "set-table-cells";
  private readonly pageIndex: number;
  private readonly mcid: number;
  private readonly tags: ReadonlyMap<string, CellTag>;
  private previous: Map<string, CellTag> | null = null;

  constructor(opts: {
    pageIndex: number;
    mcid: number;
    tags: ReadonlyMap<string, CellTag>;
  }) {
    this.pageIndex = opts.pageIndex;
    this.mcid = opts.mcid;
    this.tags = opts.tags;
  }

  apply(doc: EditorDocument): void {
    const table = doc.table(this.pageIndex, this.mcid);
    if (!table || table.cannotEdit) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.review.table.cannotEdit",
            "This table's tags can't be changed.",
          ),
        ),
      );
    }
    this.previous ??= new Map(
      table.cells
        .filter((cell) => this.tags.has(cell.key))
        .map((cell) => [cell.key, { type: cell.type, scope: cell.scope }]),
    );
    doc.setTableCells(this.pageIndex, this.mcid, this.tags);
    doc.page(this.pageIndex).bumpRevision();
  }

  revert(doc: EditorDocument): void {
    if (!this.previous) return;
    doc.setTableCells(this.pageIndex, this.mcid, this.previous);
    doc.page(this.pageIndex).bumpRevision();
  }
}
