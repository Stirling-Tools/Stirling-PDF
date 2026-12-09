import i18n from "i18next";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import { descriptionCoalesceKey } from "@editor/tools/pdfTextEditor/commands/SetAltTextCommand";
import {
  oneObjectPerMarkList,
  restoreObject,
  retagObject,
  type ObjectRetag,
} from "@editor/tools/pdfTextEditor/commands/retagObjects";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type {
  AddedElement,
  DescribableType,
} from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  ARTIFACT_TAG,
  highestMcid,
  innermostMcid,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { retaggableGraphic } from "@editor/tools/pdfTextEditor/util/graphicAccessibility";

interface Plan {
  /** The element the shapes are given; null when they become artifacts. */
  element: { mcid: number; type: DescribableType } | null;
  tag: TagMark;
  objects: ObjectRetag[];
  shapes: { id: string; mcid: number | null; artifact: boolean }[];
  /** Elements the session added that no other content holds, which the shapes leave empty. */
  emptied: AddedElement[];
}

/**
 * Tag vector shapes as one new Figure or Formula, every path carrying its one
 * MCID, or make them all artifacts, where retaggableGraphic allows. This is
 * how a chart or diagram drawn as many paths gets one description. Like
 * TagImageCommand it changes the shapes' marks, so the save regenerates the
 * page and gives the new element its place in the tree; the save's repair
 * gives each sequence PDFium writes for the shapes its own MCID in that one
 * element. Shapes leaving a figure the session added take it with them once
 * no other content holds it.
 */
export class TagGraphicCommand implements Command {
  readonly type = "tag-graphic";
  private readonly pageIndex: number;
  private readonly shapeIds: readonly string[];
  private readonly as: DescribableType | "artifact";
  private readonly alt: string | null;
  /** Chosen on first apply, so a redo reuses its MCID. */
  private plan: Plan | null = null;

  constructor(opts: {
    pageIndex: number;
    shapeIds: readonly string[];
    as: DescribableType | "artifact";
    /** The new element's description. */
    alt?: string | null;
  }) {
    this.pageIndex = opts.pageIndex;
    this.shapeIds = [...opts.shapeIds];
    this.as = opts.as;
    this.alt = opts.alt ?? null;
  }

  apply(doc: EditorDocument): void {
    this.plan ??= this.planTagging(doc);
    if (!this.plan) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotTagGraphic",
            "These shapes can't be tagged as one graphic.",
          ),
        ),
      );
    }
    const { element, tag, objects, shapes, emptied } = this.plan;
    const done: ObjectRetag[] = [];
    try {
      for (const object of objects) {
        retagObject(doc, object, tag);
        done.push(object);
      }
    } catch (err) {
      for (const object of done.reverse()) restoreObject(doc, object, tag.name);
      throw new RolledBackError(err);
    }
    const structure = doc.structure(this.pageIndex);
    for (const { mcid } of emptied) structure.removeElement(mcid);
    if (element) {
      structure.addElement(element.mcid, element.type);
      if (this.alt !== null) structure.setAlt(element.mcid, this.alt);
    }
    const page = doc.page(this.pageIndex);
    for (const { id } of shapes) {
      const shape = page.findShape(id);
      if (!shape) continue;
      shape.mcid = tag.mcid;
      shape.artifact = tag.name === ARTIFACT_TAG;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }

  revert(doc: EditorDocument): void {
    if (!this.plan) return;
    const { element, tag, objects, shapes, emptied } = this.plan;
    const structure = doc.structure(this.pageIndex);
    if (element) structure.removeElement(element.mcid);
    for (const object of [...objects].reverse()) {
      restoreObject(doc, object, tag.name);
    }
    for (const removed of emptied) structure.restoreElement(removed);
    const page = doc.page(this.pageIndex);
    for (const { id, mcid, artifact } of shapes) {
      const shape = page.findShape(id);
      if (!shape) continue;
      shape.mcid = mcid;
      shape.artifact = artifact;
    }
    page.markDirty();
    page.markNeedsGenerate();
  }

  /** Describing an untagged graphic and typing on in its field is one undo step. */
  coalesceKey(): string | null {
    const mcid = this.plan?.element?.mcid;
    if (mcid === undefined || this.alt === null) return null;
    return descriptionCoalesceKey(this.pageIndex, mcid);
  }

  private planTagging(doc: EditorDocument): Plan | null {
    const page = doc.page(this.pageIndex);
    const selected = this.shapeIds.map((id) => page.findShape(id));
    if (selected.length === 0 || selected.some((s) => !s)) return null;
    const shapes = selected.map((s) => s!);
    const from = retaggableGraphic(
      doc,
      shapes.map((s) => s.snapshot()),
    );
    if (!from) return null;
    if (this.as === "artifact" && shapes.every((s) => s.artifact)) return null;

    const structure = doc.structure(this.pageIndex);
    const held = mcidsOutside(page, new Set(this.shapeIds));
    const emptied = from.addedMcids
      .filter((mcid) => !held.has(mcid))
      .flatMap((mcid) => structure.standaloneAdded(mcid) ?? []);
    const objects = oneObjectPerMarkList(
      doc.module,
      from.parts.map(({ ptr, marks }) => ({ ptr, dropped: marks })),
    );
    const before = shapes.map(({ id, mcid, artifact }) => ({
      id,
      mcid,
      artifact,
    }));
    if (this.as === "artifact") {
      const tag = { name: ARTIFACT_TAG, mcid: null };
      return { element: null, tag, objects, shapes: before, emptied };
    }
    const mcid = structure.freeMcid(highestMcid(doc.module, page.pagePtr));
    return {
      element: { mcid, type: this.as },
      tag: { name: this.as, mcid },
      objects,
      shapes: before,
      emptied,
    };
  }
}

/**
 * The MCIDs the page's text, images and other shapes carry. An image and a
 * path auto-tagged in one sequence share a figure, and the image keeps it
 * after a replacement moves it to a mark list of its own.
 */
function mcidsOutside(page: Page, chosen: ReadonlySet<string>): Set<number> {
  const held = new Set<number>();
  for (const shape of page.shapes) {
    if (!chosen.has(shape.id) && shape.mcid !== null) held.add(shape.mcid);
  }
  for (const image of page.images) {
    if (image.mcid !== null) held.add(image.mcid);
  }
  for (const run of page.runs) {
    const mcid = innermostMcid(run.tagMarks);
    if (mcid !== null) held.add(mcid);
  }
  return held;
}
