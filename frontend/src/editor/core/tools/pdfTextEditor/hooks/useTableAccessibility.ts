import { useMemo } from "react";
import { SetTableCellsCommand } from "@editor/tools/pdfTextEditor/commands/SetTableCellsCommand";
import {
  canTagTable,
  TagTableCommand,
} from "@editor/tools/pdfTextEditor/commands/TagTableCommand";
import { UntagTableCommand } from "@editor/tools/pdfTextEditor/commands/UntagTableCommand";
import { RestoreTableCommand } from "@editor/tools/pdfTextEditor/commands/RestoreTableCommand";
import {
  headerTags,
  tableHeaders,
  type CellTag,
  type TableHeaders,
  type TaggedTable,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  PageSnapshot,
  SelectionState,
  TableSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import { overlaps } from "@editor/tools/pdfTextEditor/util/tableAdoption";
import { detectTables } from "@editor/tools/pdfTextEditor/util/tableDetection";
import { retaggableText } from "@editor/tools/pdfTextEditor/util/textAccessibility";

/** The tagged table the selected text is in, and ways to change its cells' tags. */
export interface TaggedTableControl {
  kind: "tagged";
  table: TaggedTable;
  headers: TableHeaders;
  /** Sets the tag of the cell holding the selected text; null when it is in no cell or the table cannot be edited. */
  onSetCell: ((tag: CellTag) => void) | null;
  /** Null when the table cannot be edited. */
  onSetHeaders: ((headers: TableHeaders) => void) | null;
  /** Null when the table cannot be edited. */
  onUntag: (() => void) | null;
}

/**
 * An untagged table the selected text is in, which can be tagged as one:
 * text the page lays out as a table, or a table of the file's the session
 * untagged, which tagging puts back.
 */
export interface UntaggedTableControl {
  kind: "untagged";
  rows: number;
  cols: number;
  onTag: () => void;
}

export type TableAccessibilityControl =
  | TaggedTableControl
  | UntaggedTableControl;

/**
 * The table the selected text is in: the tagged one holding it, or an
 * untagged one the page draws that can be tagged. Null for any other
 * selection, and for text in neither.
 */
export function useTableAccessibility(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
): TableAccessibilityControl | null {
  return useMemo(() => {
    const doc = store.document;
    if (!doc || selection.imageIds.length > 0 || selection.shapeIds.length) {
      return null;
    }
    const ids = new Set(selection.runIds);
    const page = state.pages.find((p) => p.runs.some((r) => ids.has(r.id)));
    const run = page?.runs.find((r) => ids.has(r.id));
    if (!page || !run) return null;
    const pageIndex = page.pageIndex;
    const table =
      run.mcid === undefined ? null : doc.table(pageIndex, run.mcid);
    if (table) {
      const mcid = run.mcid!;
      const setTags = (tags: Map<string, CellTag>) =>
        store.dispatch(new SetTableCellsCommand({ pageIndex, mcid, tags }));
      const editable = table.cannotEdit === null;
      const cell = table.cell === null ? null : table.cells[table.cell];
      return {
        kind: "tagged",
        table,
        headers: tableHeaders(table.cells),
        onSetCell:
          editable && cell
            ? (tag) => setTags(new Map([[cell.key, tag]]))
            : null,
        onSetHeaders: editable
          ? (headers) => {
              const tags = new Map<string, CellTag>();
              for (const [index, tag] of headerTags(table.cells, headers)) {
                tags.set(table.cells[index].key, tag);
              }
              setTags(tags);
            }
          : null,
        onUntag: editable
          ? () => store.dispatch(new UntagTableCommand({ pageIndex, mcid }))
          : null,
      };
    }
    const untaggedFile =
      run.mcid === undefined
        ? null
        : doc.untaggedFileTable(pageIndex, run.mcid);
    if (untaggedFile) {
      const { key, rows, cols } = untaggedFile;
      return {
        kind: "untagged",
        rows,
        cols,
        onTag: () =>
          store.dispatch(new RestoreTableCommand({ pageIndex, key })),
      };
    }
    // Text the file tags is in its own structure; untagged text, and text
    // the session gave an element of its own, can still become a table.
    const from = retaggableText(doc, run);
    if (!from || from.kind === "artifact") return null;
    const untagged = drawnTables(page).find((t) =>
      t.cells.some((cell) => cell.runIds.includes(run.id)),
    );
    if (!untagged || !canTagTable(doc, pageIndex, untagged)) return null;
    return {
      kind: "untagged",
      rows: untagged.rows,
      cols: untagged.cols,
      onTag: () =>
        store.dispatch(new TagTableCommand({ pageIndex, table: untagged })),
    };
  }, [store, state.pages, selection]);
}

/**
 * The tables the page draws, as the table overlay finds them: those the
 * editor inserted or adopted, and those recognized in its text.
 */
export function drawnTables(page: PageSnapshot): TableSnapshot[] {
  const synthetic = page.tables ?? [];
  // A recognized table overlapping an inserted one is that one's own cells.
  const detected = detectTables(
    page.runs,
    page.pageIndex,
    {},
    page.rules ?? [],
  ).filter((d) => !synthetic.some((s) => overlaps(d.bounds, s.bounds)));
  return [...synthetic, ...detected];
}
