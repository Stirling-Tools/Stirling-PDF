import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import {
  oneObjectPerMarkList,
  restoreObject,
  retagObject,
  type ObjectRetag,
} from "@editor/tools/pdfTextEditor/commands/retagObjects";
import {
  movable,
  sharingMarkLists,
} from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  addedTableMcid,
  type AddedElement,
  type AddedTable,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  DATA_CELL,
  type CellTag,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import {
  highestMcid,
  readTagMarks,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import type { TableSnapshot } from "@editor/tools/pdfTextEditor/types";
import { retaggableText } from "@editor/tools/pdfTextEditor/util/textAccessibility";

interface Plan {
  table: AddedTable;
  /** Each object with the tag its cell gives it. */
  objects: { object: ObjectRetag; tag: TagMark }[];
  /** Elements the session added for text the table now holds, dropped while it does. */
  replaced: AddedElement[];
  /** The cells' runs, with their marks before. */
  runs: { id: string; marks: readonly TagMark[]; tag: TagMark }[];
  /** Images drawn on the cells' mark lists, as they were before. */
  images: {
    id: string;
    mcid: number | null;
    artifact: boolean;
    tag: TagMark;
  }[];
}

/**
 * Tag a table drawn as untagged text as one: a TH or TD per cell, each
 * holding its cell's content as one MCID, the first row headers of its
 * columns when there are rows below it. Like TagTextCommand this changes the
 * content's marks, so the save regenerates the page and then writes the
 * table into the tree (addElements).
 */
export class TagTableCommand implements Command {
  readonly type = "tag-table";
  private readonly pageIndex: number;
  private readonly grid: TableSnapshot;
  /** Made on first apply, so a redo reuses its MCIDs. */
  private plan: Plan | null = null;

  constructor(opts: { pageIndex: number; table: TableSnapshot }) {
    this.pageIndex = opts.pageIndex;
    this.grid = opts.table;
  }

  apply(doc: EditorDocument): void {
    this.plan ??= planTable(doc, this.pageIndex, this.grid);
    if (!this.plan) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.review.table.cannotTag",
            "This table's text can't be tagged as a table.",
          ),
        ),
      );
    }
    const { table, objects, replaced, runs, images } = this.plan;
    const done: { object: ObjectRetag; tag: TagMark }[] = [];
    try {
      for (const step of objects) {
        retagObject(doc, step.object, step.tag);
        done.push(step);
      }
    } catch (err) {
      for (const { object, tag } of done.reverse()) {
        restoreObject(doc, object, tag.name);
      }
      throw new RolledBackError(err);
    }
    const page = doc.page(this.pageIndex);
    const structure = doc.structure(this.pageIndex);
    for (const element of replaced) structure.removeElement(element.mcid);
    structure.addTable(table);
    for (const { id, tag } of runs) {
      const run = page.findRun(id);
      if (run) run.tagMarks = [tag];
    }
    for (const { id, tag } of images) {
      const image = page.findImage(id);
      if (!image) continue;
      image.artifact = false;
      image.mcid = tag.mcid;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }

  revert(doc: EditorDocument): void {
    if (!this.plan) return;
    const { table, objects, replaced, runs, images } = this.plan;
    for (const { object, tag } of [...objects].reverse()) {
      restoreObject(doc, object, tag.name);
    }
    const page = doc.page(this.pageIndex);
    const structure = doc.structure(this.pageIndex);
    structure.removeTable(addedTableMcid(table));
    for (const element of replaced) structure.restoreElement(element);
    for (const { id, marks } of runs) {
      const run = page.findRun(id);
      if (run) run.tagMarks = marks;
    }
    for (const { id, mcid, artifact } of images) {
      const image = page.findImage(id);
      if (!image) continue;
      image.mcid = mcid;
      image.artifact = artifact;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }
}

/** True when TagTableCommand can tag `table`. */
export function canTagTable(
  doc: EditorDocument,
  pageIndex: number,
  table: TableSnapshot,
): boolean {
  return planTable(doc, pageIndex, table) !== null;
}

/**
 * The plan for tagging `grid`, or null when it cannot be: when any of its
 * text belongs to an element other than one the session added for that text
 * alone, is an artifact, or is drawn in one marked-content sequence with
 * text outside its cell, which one MCID per cell could not split.
 */
function planTable(
  doc: EditorDocument,
  pageIndex: number,
  grid: TableSnapshot,
): Plan | null {
  const structure = doc.structure(pageIndex);
  if (structure.cannotAddElement() !== null) return null;
  const page = doc.page(pageIndex);
  const owned = (mcid: number) => structure.owns(mcid);
  let nextMcid = structure.freeMcid(highestMcid(doc.module, page.pagePtr));
  const header = grid.rows > 1;
  const objects: Plan["objects"] = [];
  const replaced = new Map<number, AddedElement>();
  const runs: Plan["runs"] = [];
  const images: Plan["images"] = [];
  const cells: AddedTable["cells"] = [];
  for (const cell of grid.cells) {
    const tag: CellTag =
      header && cell.row === 0 ? { type: "TH", scope: "Column" } : DATA_CELL;
    const place = {
      row: cell.row,
      col: cell.col,
      rowSpan: cell.rowSpan,
      colSpan: cell.colSpan,
      ...tag,
    };
    const cellRuns = cell.runIds.flatMap((id) => {
      const run = page.findRun(id);
      return run ? [run] : [];
    });
    if (cellRuns.length === 0) {
      cells.push({ ...place, mcid: null });
      continue;
    }
    const mcid = nextMcid++;
    const mark: TagMark = { name: tag.type, mcid };
    const inCell = new Set(cellRuns.map((run) => run.id));
    const cellObjects: ObjectRetag[] = [];
    for (const run of cellRuns) {
      const from = retaggableText(doc, run.snapshot());
      const members = collectMemberPtrs(run);
      if (!from || from.kind === "artifact" || members.includes(0)) {
        return null;
      }
      if (from.kind === "added") replaced.set(from.element.mcid, from.element);
      // Such an object would keep its element, its text read outside the cell.
      const heldElsewhere = (mark: TagMark) =>
        mark.mcid !== null &&
        owned(mark.mcid) &&
        !(from.kind === "added" && mark.mcid === from.element.mcid);
      if (
        members.some((ptr) => readTagMarks(doc.module, ptr).some(heldElsewhere))
      ) {
        return null;
      }
      const movableObjects = (ptrs: readonly number[]) =>
        ptrs.flatMap((ptr) => {
          const dropped = readTagMarks(doc.module, ptr);
          return movable(from, dropped, owned) ? [{ ptr, dropped }] : [];
        });
      const own = movableObjects(members);
      if (own.length === 0) return null;
      const sharing = sharingMarkLists(doc, page, run, own);
      if (sharing.runs.some((other) => !inCell.has(other.id))) return null;
      cellObjects.push(...own);
      runs.push({ id: run.id, marks: run.tagMarks, tag: mark });
      for (const image of sharing.images) {
        if (images.some((seen) => seen.id === image.id)) continue;
        images.push({
          id: image.id,
          mcid: image.mcid,
          artifact: image.artifact,
          tag: mark,
        });
      }
    }
    for (const object of oneObjectPerMarkList(doc.module, cellObjects)) {
      objects.push({ object, tag: mark });
    }
    cells.push({ ...place, mcid });
  }
  if (!cells.some((cell) => cell.mcid !== null)) return null;
  return {
    table: { rows: grid.rows, cols: grid.cols, cells },
    objects,
    replaced: [...replaced.values()],
    runs,
    images,
  };
}
