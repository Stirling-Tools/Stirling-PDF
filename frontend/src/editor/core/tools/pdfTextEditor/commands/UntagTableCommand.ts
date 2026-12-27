import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import { collectMemberPtrs } from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import {
  oneObjectPerMarkList,
  type ObjectRetag,
} from "@editor/tools/pdfTextEditor/commands/retagObjects";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { AddedTable } from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  addTagMark,
  innermostMcid,
  readTagMarks,
  removeTagMark,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";

type Plan =
  | { kind: "file"; key: string }
  | {
      kind: "added";
      key: number;
      table: AddedTable;
      objects: ObjectRetag[];
      runs: { id: string; marks: readonly TagMark[] }[];
      images: { id: string; mcid: number | null }[];
    };

/**
 * Untag the table holding the content `mcid` marks. A table the session
 * tagged is taken off its content, which is untagged again, so the page is
 * regenerated. A table the file tags is replaced with paragraphs by the save
 * (replaceTableWithParagraphs); its content keeps its marks.
 */
export class UntagTableCommand implements Command {
  readonly type = "untag-table";
  private readonly pageIndex: number;
  private readonly mcid: number;
  private plan: Plan | null = null;

  constructor(opts: { pageIndex: number; mcid: number }) {
    this.pageIndex = opts.pageIndex;
    this.mcid = opts.mcid;
  }

  apply(doc: EditorDocument): void {
    this.plan ??= planUntag(doc, this.pageIndex, this.mcid);
    if (!this.plan) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.review.table.cannotEdit",
            "This table's tags can't be changed.",
          ),
        ),
      );
    }
    if (this.plan.kind === "file") {
      doc.setFileTableUntagged(this.plan.key, true);
      doc.page(this.pageIndex).bumpRevision();
      return;
    }
    const { key, objects, runs, images } = this.plan;
    const done: ObjectRetag[] = [];
    try {
      for (const object of objects) {
        untagObject(doc, object);
        done.push(object);
      }
    } catch (err) {
      for (const object of done.reverse()) restoreMarks(doc, object);
      throw new RolledBackError(err);
    }
    const page = doc.page(this.pageIndex);
    doc.structure(this.pageIndex).removeTable(key);
    for (const { id } of runs) {
      const run = page.findRun(id);
      if (run) run.tagMarks = [];
    }
    for (const { id } of images) {
      const image = page.findImage(id);
      if (image) image.mcid = null;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }

  revert(doc: EditorDocument): void {
    if (!this.plan) return;
    if (this.plan.kind === "file") {
      doc.setFileTableUntagged(this.plan.key, false);
      doc.page(this.pageIndex).bumpRevision();
      return;
    }
    const { table, objects, runs, images } = this.plan;
    for (const object of [...objects].reverse()) restoreMarks(doc, object);
    const page = doc.page(this.pageIndex);
    doc.structure(this.pageIndex).addTable(table);
    for (const { id, marks } of runs) {
      const run = page.findRun(id);
      if (run) run.tagMarks = marks;
    }
    for (const { id, mcid } of images) {
      const image = page.findImage(id);
      if (image) image.mcid = mcid;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }
}

function planUntag(
  doc: EditorDocument,
  pageIndex: number,
  mcid: number,
): Plan | null {
  const table = doc.table(pageIndex, mcid);
  if (!table || table.cannotEdit) return null;
  if (!table.added) return { kind: "file", key: table.key };
  const added = doc.structure(pageIndex).addedTable(mcid)!;
  const cellMcids = new Set(
    added.table.cells.flatMap((cell) =>
      cell.mcid === null ? [] : [cell.mcid],
    ),
  );
  const page = doc.page(pageIndex);
  const inTable = (marks: readonly TagMark[]) => {
    const own = innermostMcid(marks);
    return own !== null && cellMcids.has(own);
  };
  const runs = page.runs.filter((run) => inTable(run.tagMarks));
  const images = page.images.filter(
    (image) =>
      image.containerPtr === 0 &&
      image.mcid !== null &&
      cellMcids.has(image.mcid),
  );
  const ptrs = [
    ...runs.flatMap(collectMemberPtrs),
    ...images.map((image) => image.pdfiumObjPtr),
  ];
  const objects = oneObjectPerMarkList(
    doc.module,
    ptrs.flatMap((ptr) => {
      const marks = readTagMarks(doc.module, ptr);
      const dropped = marks.filter(
        (mark) => mark.mcid !== null && cellMcids.has(mark.mcid),
      );
      return dropped.length > 0 ? [{ ptr, dropped }] : [];
    }),
  );
  return {
    kind: "added",
    key: added.key,
    table: added.table,
    objects,
    runs: runs.map((run) => ({ id: run.id, marks: run.tagMarks })),
    images: images.map((image) => ({ id: image.id, mcid: image.mcid })),
  };
}

function untagObject(doc: EditorDocument, object: ObjectRetag): void {
  for (const mark of [...object.dropped].reverse()) {
    if (!removeTagMark(doc.module, object.ptr, mark.name)) {
      throw new Error("PDFium could not remove a tag");
    }
  }
}

/** Undo untagObject. Best effort. */
function restoreMarks(doc: EditorDocument, object: ObjectRetag): void {
  for (const mark of object.dropped) {
    addTagMark(doc.module, doc.docPtr, object.ptr, mark);
  }
}
