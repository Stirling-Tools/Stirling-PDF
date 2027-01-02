import i18n from "i18next";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  RolledBackError,
  type Command,
} from "@editor/tools/pdfTextEditor/commands/Command";
import {
  collectContainersByPtr,
  collectMemberPtrs,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import {
  liftUntaggedForms,
  untaggedForms,
} from "@editor/tools/pdfTextEditor/commands/liftFromForm";
import {
  furnitureKind,
  type Furniture,
} from "@editor/tools/pdfTextEditor/model/artifactKind";
import {
  TagCommentCommand,
  taggableComments,
} from "@editor/tools/pdfTextEditor/commands/TagCommentCommand";
import {
  TagFormFieldCommand,
  taggableFormFields,
} from "@editor/tools/pdfTextEditor/commands/TagFormFieldCommand";
import {
  TagLinkCommand,
  taggableLinks,
} from "@editor/tools/pdfTextEditor/commands/TagLinkCommand";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { PageRect } from "@editor/tools/pdfTextEditor/types";
import {
  displayBox,
  taggedContentInReadingOrder,
} from "@editor/tools/pdfTextEditor/util/elementPlacement";
import {
  layoutOrder,
  textDirection,
  pageRules,
  type LayoutItem,
} from "@editor/tools/pdfTextEditor/util/layoutOrder";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { isBackdropImage } from "@editor/tools/pdfTextEditor/util/backdropImage";
import type { PageStructure } from "@editor/tools/pdfTextEditor/model/PageStructure";
import type {
  HeadingType,
  StructureType,
} from "@editor/tools/pdfTextEditor/model/structureTypes";
import {
  ARTIFACT_TAG,
  highestMcid,
  innermostMcid,
  markListKey,
  readTagMarks,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import {
  oneObjectPerMarkList,
  restoreObject,
  retagObject,
  syncShapeTags,
  type ObjectRetag,
} from "@editor/tools/pdfTextEditor/commands/retagObjects";

const FPDF_PAGEOBJ_PATH = 2;
const FPDF_PAGEOBJ_SHADING = 4;
const TEXT_TAG: StructureType = "P";
const IMAGE_TAG: StructureType = "Figure";

/** A run a step tags, and the marks it had before. */
interface StepRun {
  id: string;
  marks: readonly TagMark[];
}

/** An image drawn on a mark list a text step tags, as it was before. */
interface StepImage {
  id: string;
  mcid: number | null;
  artifact: boolean;
}

type Step =
  | {
      kind: "text";
      runs: StepRun[];
      images: StepImage[];
      type: StructureType;
      mcid: number;
      objects: ObjectRetag[];
    }
  | {
      kind: "furniture";
      runs: StepRun[];
      images: StepImage[];
      tag: TagMark;
      objects: ObjectRetag[];
    }
  | { kind: "image"; imageId: string; mcid: number; object: ObjectRetag }
  | {
      kind: "artifactImage";
      imageId: string;
      tag: TagMark;
      object: ObjectRetag;
    }
  | { kind: "artifact"; object: ObjectRetag };

/** A step that gives content an element of its own. */
type ElementStep = Extract<Step, { kind: "text" | "image" }>;

interface Located {
  at: number;
  step: Step;
}

interface Plan {
  /** The new elements' first, in the order they join the structure tree. */
  steps: Step[];
  /** Each new element's predecessor in reading order, by its MCID. */
  follows: Map<number, number | null>;
}

/**
 * Tag the untagged content drawn directly by a page, as a starting point the
 * user then corrects: each text block the heading `headings` names it as (by
 * run id) or else a P, each image a Figure unless isBackdropImage makes it a
 * plain artifact, or an artifact of the kind
 * `furniture` names it as (by run or image id), every other object an
 * artifact, the new elements read in the order the page lays them out
 * (layoutOrder). Content already
 * tagged or marked an artifact is left alone. Content marked with an MCID no
 * element owns counts as untagged, losing that mark. The first apply lifts
 * each untagged form onto the page (liftUntaggedForms) to tag what it draws,
 * and undo leaves it lifted. Content in any other form XObject is left
 * alone: the editor cannot tag inside one. Each link and
 * form field no element holds is then tagged (TagLinkCommand,
 * TagFormFieldCommand), where it can be. The page must already be read.
 */
export class TagPageContentCommand implements Command {
  readonly type = "tag-page-content";
  readonly pageIndex: number;
  private readonly furniture: ReadonlyMap<string, Furniture>;
  private readonly headings: ReadonlyMap<string, HeadingType>;
  /** Chosen on first apply, so a redo reuses its MCIDs. */
  private plan: Plan | null = null;
  /** The annotations the first apply tagged, which a redo tags again. */
  private annotations: Command[] | null = null;

  constructor(opts: {
    pageIndex: number;
    furniture?: ReadonlyMap<string, Furniture>;
    headings?: ReadonlyMap<string, HeadingType>;
  }) {
    this.pageIndex = opts.pageIndex;
    this.furniture = opts.furniture ?? new Map();
    this.headings = opts.headings ?? new Map();
  }

  apply(doc: EditorDocument): void {
    const page = doc.page(this.pageIndex);
    const structure = doc.structure(this.pageIndex);
    if (!page.loaded || structure.cannotAddElement() !== null) {
      throw new RolledBackError(
        new Error(
          i18n.t(
            "pdfTextEditor.inspector.accessibility.cannotTagPage",
            "This page's content can't be tagged.",
          ),
        ),
      );
    }
    if (!this.plan) liftUntaggedForms(doc, page);
    this.plan ??= planTagging(
      doc,
      page,
      structure,
      this.furniture,
      this.headings,
    );
    const done: Step[] = [];
    try {
      for (const step of this.plan.steps) {
        applyStep(doc, page, structure, step, this.plan.follows);
        done.push(step);
      }
      this.tagAnnotations(doc);
    } catch (err) {
      for (const step of done.reverse()) revertStep(doc, page, structure, step);
      throw new RolledBackError(err);
    }
    syncShapeTags(doc, page);
    page.markDirty();
    page.markNeedsGenerate();
  }

  revert(doc: EditorDocument): void {
    if (!this.plan) return;
    const page = doc.page(this.pageIndex);
    const structure = doc.structure(this.pageIndex);
    for (const tag of [...(this.annotations ?? [])].reverse()) {
      tag.revert(doc);
    }
    for (const step of [...this.plan.steps].reverse()) {
      revertStep(doc, page, structure, step);
    }
    syncShapeTags(doc, page);
    page.markDirty();
    page.markNeedsGenerate();
  }

  describe(): string {
    return i18n.t("pdfTextEditor.commands.tagPageContent", "Auto-tag page");
  }

  /**
   * Tag the links, form fields and comments once the text is, which links cut
   * from, fields are named by and comments read after: on the first apply
   * each one that can be, and on a redo the same ones. Throws, with none
   * tagged, when a redo cannot.
   */
  private tagAnnotations(doc: EditorDocument): void {
    if (this.annotations === null) {
      this.annotations = [];
      for (const tag of this.annotationTags(doc)) {
        try {
          tag.apply(doc);
          this.annotations.push(tag);
        } catch {
          /* left untagged rather than failing the page */
        }
      }
      return;
    }
    const done: Command[] = [];
    try {
      for (const tag of this.annotations) {
        tag.apply(doc);
        done.push(tag);
      }
    } catch (err) {
      for (const tag of done.reverse()) tag.revert(doc);
      throw err;
    }
  }

  private annotationTags(doc: EditorDocument): Command[] {
    const pageIndex = this.pageIndex;
    return [
      ...taggableLinks(doc, pageIndex).map(
        ({ annotation }) => new TagLinkCommand({ pageIndex, annotation }),
      ),
      ...taggableFormFields(doc, pageIndex).map(
        ({ annotation }) => new TagFormFieldCommand({ pageIndex, annotation }),
      ),
      ...taggableComments(doc, pageIndex).map(
        ({ annotation }) => new TagCommentCommand({ pageIndex, annotation }),
      ),
    ];
  }
}

/**
 * The runs TagPageContentCommand would tag as text on the page, which must
 * already be read, by id in the order their elements join the structure
 * tree. Furniture is left out of the plan here, so its runs are listed too.
 */
export function textRunsToTag(
  doc: EditorDocument,
  pageIndex: number,
): string[] {
  const structure = doc.structure(pageIndex);
  if (structure.cannotAddElement() !== null) return [];
  const { steps } = planTagging(
    doc,
    doc.page(pageIndex),
    structure,
    new Map(),
    new Map(),
  );
  return steps.flatMap((step) =>
    step.kind === "text" ? step.runs.map((run) => run.id) : [],
  );
}

/** True when TagPageContentCommand would change anything on the page, which must already be read. */
export function hasUntaggedContent(
  doc: EditorDocument,
  pageIndex: number,
): boolean {
  const structure = doc.structure(pageIndex);
  if (structure.cannotAddElement() !== null) return false;
  const { steps } = planTagging(
    doc,
    doc.page(pageIndex),
    structure,
    new Map(),
    new Map(),
  );
  return (
    steps.length > 0 ||
    untaggedForms(doc, doc.page(pageIndex)).length > 0 ||
    taggableLinks(doc, pageIndex).length > 0 ||
    taggableFormFields(doc, pageIndex).length > 0 ||
    taggableComments(doc, pageIndex).length > 0
  );
}

/** The untagged content as steps, and where each new element reads. */
function planTagging(
  doc: EditorDocument,
  page: Page,
  structure: PageStructure,
  furniture: ReadonlyMap<string, Furniture>,
  headings: ReadonlyMap<string, HeadingType>,
): Plan {
  const m = doc.module;
  const marks = new Map<number, TagMark[]>();
  const marksOf = (ptr: number): TagMark[] => {
    if (!marks.has(ptr)) marks.set(ptr, readTagMarks(m, ptr));
    return marks.get(ptr)!;
  };
  /** The marks the object loses when tagged; null when it is not untagged. */
  const untagged = (ptr: number): TagMark[] | null => {
    const tags = marksOf(ptr);
    if (tags.some((tag) => tag.name === ARTIFACT_TAG)) return null;
    const mcid = innermostMcid(tags);
    return mcid === null || !structure.element(mcid) ? tags : null;
  };

  const order = contentOrder(m, page.pagePtr);
  let nextMcid = structure.freeMcid(highestMcid(m, page.pagePtr));
  const located: Located[] = [];
  // Objects on one mark list can only carry one tag between them (markListKey),
  // so the first step to reach a list claims every object drawn on it.
  const byList = new Map<number, Located>();
  const stepSharingAList = (objects: readonly ObjectRetag[]) => {
    for (const { ptr } of objects) {
      const key = markListKey(m, ptr);
      const owner = key === null ? undefined : byList.get(key);
      if (owner) return owner;
    }
    return null;
  };
  const claim = (objects: readonly ObjectRetag[], entry: Located) => {
    located.push(entry);
    for (const { ptr } of objects) {
      const key = markListKey(m, ptr);
      if (key !== null) byList.set(key, entry);
    }
  };
  const joinStep = (
    owner: Located,
    at: number,
    run: StepRun,
    objects: ObjectRetag[],
  ) => {
    let step = owner.step;
    if (step.kind !== "text" && step.kind !== "furniture") return;
    // The list takes one tag whichever run reached it first, and hiding content a
    // reader needs is worse than reading a page number out, so text wins.
    if (step.kind === "furniture" && !furniture.has(run.id)) {
      step = {
        kind: "text",
        runs: step.runs,
        images: step.images,
        type: headings.get(run.id) ?? TEXT_TAG,
        mcid: nextMcid++,
        objects: step.objects,
      };
      owner.step = step;
    } else if (step.kind === "text" && step.type === TEXT_TAG) {
      step.type = headings.get(run.id) ?? TEXT_TAG;
    }
    owner.at = Math.min(owner.at, at);
    step.runs.push(run);
    step.objects.push(...objects);
    for (const { ptr } of objects) {
      const key = markListKey(m, ptr);
      if (key !== null) byList.set(key, owner);
    }
  };

  for (const run of page.runs) {
    const containers = collectContainersByPtr(run);
    const members = collectMemberPtrs(run);
    if (
      members.length === 0 ||
      members.some((ptr) => ptr === 0 || containers.get(ptr))
    ) {
      continue;
    }
    // A run with a tagged member is part of an element already; an artifact
    // member beside untagged text, such as a bullet, stays one.
    if (members.some((ptr) => !untagged(ptr) && !isArtifact(marksOf(ptr)))) {
      continue;
    }
    const objects = members.flatMap((ptr) => {
      const dropped = untagged(ptr);
      return dropped ? [{ ptr, dropped }] : [];
    });
    if (objects.length === 0) continue;
    const at = Math.min(
      ...objects.map(({ ptr }) => order.get(ptr) ?? Infinity),
    );
    const stepRun = { id: run.id, marks: run.tagMarks };
    const sharing = stepSharingAList(objects);
    if (sharing) {
      joinStep(sharing, at, stepRun, objects);
      continue;
    }
    const kind = furniture.get(run.id);
    claim(objects, {
      at,
      step: kind
        ? {
            kind: "furniture",
            runs: [stepRun],
            images: [],
            tag: furnitureTag(kind),
            objects,
          }
        : {
            kind: "text",
            runs: [stepRun],
            images: [],
            type: headings.get(run.id) ?? TEXT_TAG,
            mcid: nextMcid++,
            objects,
          },
    });
  }

  const onPage = page.images.filter((image) => image.containerPtr === 0);
  const backdrops = new Set(
    onPage.filter((image) => isBackdropImage(m, page, image)),
  );
  const picturedLists = new Set(
    onPage.flatMap((image) => {
      const key = backdrops.has(image)
        ? null
        : markListKey(m, image.pdfiumObjPtr);
      return key === null ? [] : [key];
    }),
  );
  const isBackdrop = (image: (typeof onPage)[number]) => {
    if (!backdrops.has(image)) return false;
    const key = markListKey(m, image.pdfiumObjPtr);
    return key === null || !picturedLists.has(key);
  };

  for (const image of page.images) {
    const dropped =
      image.containerPtr === 0 ? untagged(image.pdfiumObjPtr) : null;
    if (!dropped) continue;
    const object = { ptr: image.pdfiumObjPtr, dropped };
    // Drawn in a text block's marked content: retagging the block retags it too.
    const owner = stepSharingAList([object]);
    if (owner) {
      if (owner.step.kind === "text" || owner.step.kind === "furniture") {
        owner.step.images.push({
          id: image.id,
          mcid: image.mcid,
          artifact: image.artifact,
        });
      }
      continue;
    }
    const kind = furniture.get(image.id);
    let artifactTag: TagMark | null = null;
    if (kind) artifactTag = furnitureTag(kind);
    else if (isBackdrop(image))
      artifactTag = { name: ARTIFACT_TAG, mcid: null };
    claim([object], {
      at: order.get(image.pdfiumObjPtr) ?? Infinity,
      step: artifactTag
        ? { kind: "artifactImage", imageId: image.id, tag: artifactTag, object }
        : { kind: "image", imageId: image.id, mcid: nextMcid++, object },
    });
  }

  for (const [ptr, at] of order) {
    const type = m.FPDFPageObj_GetType(ptr);
    if (type !== FPDF_PAGEOBJ_PATH && type !== FPDF_PAGEOBJ_SHADING) continue;
    const dropped = untagged(ptr);
    if (!dropped) continue;
    const object = { ptr, dropped };
    if (stepSharingAList([object])) continue;
    claim([object], { at, step: { kind: "artifact", object } });
  }

  located.sort((a, b) => a.at - b.at);
  return readingPlan(
    page,
    located.map(({ step }) => step),
    (mcid) => structure.element(mcid) !== null,
    (mcid) => doc.placementKey(page.index, mcid),
  );
}

/**
 * `steps` with the new elements first, in the order their content reads on
 * the page among the content already tagged (layoutOrder), each read after
 * the content before it there: the file's or another new element's. The
 * order content is drawn in is no guide: a page can draw its right column
 * first, or its title last.
 */
function readingPlan(
  page: Page,
  steps: readonly Step[],
  owned: (mcid: number) => boolean,
  placementKey: (mcid: number) => string | null,
): Plan {
  const boxes = (rects: readonly PageRect[]) =>
    rects.map((rect) => displayBox(page, rect));
  const items: LayoutItem<number>[] = taggedContentInReadingOrder(page)
    .filter(({ mcid }) => owned(mcid))
    .map(({ mcid, bounds }) => ({ key: mcid, boxes: boxes([bounds]) }));
  const elements = new Map<number, ElementStep>();
  for (const step of steps) {
    if (step.kind !== "text" && step.kind !== "image") continue;
    elements.set(step.mcid, step);
    items.push({ key: step.mcid, boxes: boxes(stepBounds(page, step)) });
  }
  const order = layoutOrder(
    items,
    textDirection(page.runs.map((run) => run.text)),
    pageRules(page),
  );
  return {
    steps: [
      ...order.flatMap((mcid) => elements.get(mcid) ?? []),
      ...steps.filter((step) => step.kind !== "text" && step.kind !== "image"),
    ],
    follows: predecessors(order, elements, placementKey),
  };
}

/**
 * Each new element's predecessor in `order`. Content read after either of
 * two cells of one table is placed after the table, so where the content
 * before it is placed beside the same element as an earlier new element's,
 * it follows that element: placed after the table too, it would read first.
 */
function predecessors(
  order: readonly number[],
  elements: ReadonlyMap<number, ElementStep>,
  placementKey: (mcid: number) => string | null,
): Map<number, number | null> {
  const follows = new Map<number, number | null>();
  const placedBeside = new Map<number, string>();
  const lastBeside = new Map<string, number>();
  order.forEach((mcid, index) => {
    if (!elements.has(mcid)) return;
    const previous = order[index - 1] ?? null;
    const beside =
      previous === null
        ? null
        : (placedBeside.get(previous) ?? placementKey(previous));
    const latest = beside === null ? undefined : lastBeside.get(beside);
    follows.set(mcid, latest ?? previous);
    if (beside) {
      placedBeside.set(mcid, beside);
      lastBeside.set(beside, mcid);
    }
  });
  return follows;
}

/** Where a new element's content is drawn. */
function stepBounds(page: Page, step: ElementStep): PageRect[] {
  if (step.kind === "image") {
    return page.images
      .filter((image) => image.id === step.imageId)
      .map((image) => image.bounds);
  }
  const runIds = new Set(step.runs.map((run) => run.id));
  const imageIds = new Set(step.images.map((image) => image.id));
  return [
    ...page.runs.filter((run) => runIds.has(run.id)),
    ...page.images.filter((image) => imageIds.has(image.id)),
  ].map((object) => object.bounds);
}

/** Each page-level object's index in the page's content, by pointer. */
function contentOrder(
  m: WrappedPdfiumModule,
  pagePtr: number,
): Map<number, number> {
  const order = new Map<number, number>();
  const count = m.FPDFPage_CountObjects(pagePtr);
  for (let i = 0; i < count; i++) {
    const ptr = m.FPDFPage_GetObject(pagePtr, i);
    if (ptr) order.set(ptr, i);
  }
  return order;
}

function furnitureTag(kind: Furniture): TagMark {
  return { name: ARTIFACT_TAG, mcid: null, artifact: furnitureKind(kind) };
}

function isArtifact(tags: readonly TagMark[]): boolean {
  return tags.some((tag) => tag.name === ARTIFACT_TAG);
}

function applyStep(
  doc: EditorDocument,
  page: Page,
  structure: PageStructure,
  step: Step,
  follows: ReadonlyMap<number, number | null>,
): void {
  switch (step.kind) {
    case "text": {
      const runs = stepRuns(page, step.runs);
      const tag = { name: step.type, mcid: step.mcid };
      for (const object of oneObjectPerMarkList(doc.module, step.objects)) {
        retagObject(doc, object, tag);
      }
      for (const run of runs) run.tagMarks = [tag];
      setStepImages(page, step.images, tag);
      structure.addElement(step.mcid, step.type, follows.get(step.mcid));
      return;
    }
    case "furniture": {
      const runs = stepRuns(page, step.runs);
      for (const object of oneObjectPerMarkList(doc.module, step.objects)) {
        retagObject(doc, object, step.tag);
      }
      for (const run of runs) run.tagMarks = [step.tag];
      setStepImages(page, step.images, step.tag);
      return;
    }
    case "artifactImage": {
      const image = page.findImage(step.imageId);
      if (!image) throw new Error(`no image ${step.imageId}`);
      retagObject(doc, step.object, step.tag);
      image.artifact = true;
      return;
    }
    case "image": {
      const image = page.findImage(step.imageId);
      if (!image) throw new Error(`no image ${step.imageId}`);
      retagObject(doc, step.object, { name: IMAGE_TAG, mcid: step.mcid });
      image.mcid = step.mcid;
      structure.addElement(step.mcid, IMAGE_TAG, follows.get(step.mcid));
      return;
    }
    case "artifact":
      retagObject(doc, step.object, { name: ARTIFACT_TAG, mcid: null });
  }
}

function stepRuns(page: Page, runs: readonly StepRun[]) {
  return runs.map(({ id }) => {
    const run = page.runs.find((r) => r.id === id);
    if (!run) throw new Error(`no run ${id}`);
    return run;
  });
}

function setStepImages(
  page: Page,
  images: readonly StepImage[],
  tag: TagMark,
): void {
  for (const { id } of images) {
    const image = page.findImage(id);
    if (!image) continue;
    image.artifact = tag.name === ARTIFACT_TAG;
    image.mcid = tag.mcid;
  }
}

function restoreStepImages(page: Page, images: readonly StepImage[]): void {
  for (const { id, mcid, artifact } of images) {
    const image = page.findImage(id);
    if (!image) continue;
    image.mcid = mcid;
    image.artifact = artifact;
  }
}

function restoreRunMarks(page: Page, runs: readonly StepRun[]): void {
  for (const { id, marks } of runs) {
    const run = page.runs.find((r) => r.id === id);
    if (run) run.tagMarks = marks;
  }
}

/** Undo applyStep. Best effort: a step half applied is undone as far as it went. */
function revertStep(
  doc: EditorDocument,
  page: Page,
  structure: PageStructure,
  step: Step,
): void {
  switch (step.kind) {
    case "text": {
      for (const object of oneObjectPerMarkList(doc.module, step.objects)) {
        restoreObject(doc, object, step.type);
      }
      restoreRunMarks(page, step.runs);
      restoreStepImages(page, step.images);
      structure.removeElement(step.mcid);
      return;
    }
    case "furniture": {
      for (const object of oneObjectPerMarkList(doc.module, step.objects)) {
        restoreObject(doc, object, ARTIFACT_TAG);
      }
      restoreRunMarks(page, step.runs);
      restoreStepImages(page, step.images);
      return;
    }
    case "artifactImage": {
      restoreObject(doc, step.object, ARTIFACT_TAG);
      const image = page.findImage(step.imageId);
      if (image) image.artifact = false;
      return;
    }
    case "image": {
      restoreObject(doc, step.object, IMAGE_TAG);
      const image = page.findImage(step.imageId);
      if (image) image.mcid = innermostMcid(step.object.dropped);
      structure.removeElement(step.mcid);
      return;
    }
    case "artifact":
      restoreObject(doc, step.object, ARTIFACT_TAG);
  }
}
