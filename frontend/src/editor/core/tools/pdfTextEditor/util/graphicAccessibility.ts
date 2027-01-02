import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { PageStructure } from "@editor/tools/pdfTextEditor/model/PageStructure";
import {
  ARTIFACT_TAG,
  markListKey,
  restorableTagMarks,
  type TagMark,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import type {
  PageRect,
  PageSnapshot,
  ShapeObjectSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  ownedMcid,
  type ImageAccessibility,
} from "@editor/tools/pdfTextEditor/util/imageAccessibility";

/**
 * What can be said and done about a graphic: shapes the user selected to read
 * as one figure, such as the paths a chart or diagram is drawn with. A
 * "mixed" blocker means the file tags the shapes apart, so one description
 * cannot cover them.
 */
export type GraphicAccessibility = ImageAccessibility;

/**
 * The accessibility of `shapes` read as one graphic; null when there are none
 * or they lie on more than one page, since an element belongs to one page here.
 */
export function graphicAccessibility(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
): GraphicAccessibility | null {
  const pageIndex = shapes[0]?.pageIndex;
  if (pageIndex === undefined || shapes.some((s) => s.pageIndex !== pageIndex))
    return null;
  const retaggable = retaggableGraphic(doc, shapes) !== null;
  if (shapes.every((s) => s.artifact)) {
    return { kind: "decorative", canUndecorate: retaggable };
  }
  const structure = doc.structure(pageIndex);
  const mcid = sharedOwner(doc, shapes);
  if (mcid !== null) {
    const blocker = structure.cannotDescribe(mcid);
    if (blocker) return blocked(doc, blocker);
    if (structure.decorative(mcid)) {
      return { kind: "decorative", canUndecorate: true };
    }
    return {
      kind: "describable",
      description: structure.alt(mcid),
      type: structure.describableType(mcid),
      canBeDecorative:
        retaggable || structure.cannotMarkDecorative(mcid) === null,
    };
  }
  if (retaggable) {
    return {
      kind: "describable",
      description: null,
      type: null,
      canBeDecorative: true,
    };
  }
  const owned = shapes.some((s) => ownedMcid(doc, s) !== undefined);
  if (owned) return blocked(doc, "mixed");
  return blocked(doc, structure.cannotAddElement() ?? "untagged");
}

/**
 * An MCID of the one block every shape belongs to, when none is an artifact:
 * the file's or the session's figure for them all. Null otherwise. Compared
 * by block, since a saved figure holds an MCID for each sequence drawing it.
 */
export function sharedOwner(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
): number | null {
  const pageIndex = shapes[0]?.pageIndex;
  if (pageIndex === undefined) return null;
  const structure = doc.structure(pageIndex);
  let owner: { key: string; mcid: number } | null = null;
  for (const shape of shapes) {
    const mcid = shape.artifact ? undefined : ownedMcid(doc, shape);
    const key = mcid === undefined ? undefined : structure.block(mcid)?.key;
    if (mcid === undefined || key === undefined) return null;
    if (owner && owner.key !== key) return null;
    owner ??= { key, mcid };
  }
  return owner?.mcid ?? null;
}

/** A shape TagGraphicCommand can retag, with the marks it drops. */
export interface GraphicPart {
  shapeId: string;
  ptr: number;
  marks: readonly TagMark[];
}

/** How a set of shapes is tagged, where TagGraphicCommand can change it. */
export interface RetaggableGraphic {
  parts: GraphicPart[];
  /** Figures and formulas the session added that the shapes leave. */
  addedMcids: number[];
}

/**
 * The shapes' tags when TagGraphicCommand can give them one element, or make
 * them artifacts: shapes the page itself draws, whose save can add an
 * element, each untagged, an artifact, or in a figure or formula the session
 * added. Null for content the file's elements own, drawn in one
 * marked-content sequence with content outside the selection, which can only
 * be tagged with it, or under a mark retagging could not put back whole.
 */
export function retaggableGraphic(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
): RetaggableGraphic | null {
  const pageIndex = shapes[0]?.pageIndex;
  if (pageIndex === undefined) return null;
  if (shapes.some((s) => s.pageIndex !== pageIndex || !s.movable)) return null;
  const structure = doc.structure(pageIndex);
  if (structure.cannotAddElement()) return null;
  const page = doc.page(pageIndex);
  const parts: GraphicPart[] = [];
  const addedMcids = new Set<number>();
  for (const snapshot of shapes) {
    const shape = page.findShape(snapshot.id);
    if (!shape) return null;
    const marks = restorableTagMarks(doc.module, shape.pdfiumObjPtr);
    if (!marks) return null;
    for (const mark of marks) {
      const held = heldBy(structure, mark);
      if (held === "file") return null;
      if (typeof held === "number") addedMcids.add(held);
    }
    parts.push({ shapeId: shape.id, ptr: shape.pdfiumObjPtr, marks });
  }
  if (sharesListOutside(doc, page, parts)) return null;
  return { parts, addedMcids: [...addedMcids] };
}

/**
 * What holds content a mark puts it in: nothing, for an artifact or an MCID
 * no element owns; the MCID of a figure or formula the session added on its
 * own; or "file" for anything else, which the shapes cannot leave here.
 */
function heldBy(
  structure: PageStructure,
  mark: TagMark,
): number | null | "file" {
  if (mark.name === ARTIFACT_TAG || mark.mcid === null) return null;
  if (!structure.owns(mark.mcid)) return null;
  const standalone =
    structure.isAdded(mark.mcid) &&
    structure.describableType(mark.mcid) !== null &&
    structure.standaloneAdded(mark.mcid) !== null;
  return standalone ? mark.mcid : "file";
}

/**
 * The objects the page draws directly, by mark list (markListKey), as of its
 * revision. Read once per page, not per selection change: pages of charts
 * draw thousands of paths. Every edit that moves a mark bumps the revision.
 */
const listMembersByPage = new WeakMap<
  Page,
  { revision: number; members: Map<number, number[]> }
>();

function sharesListOutside(
  doc: EditorDocument,
  page: Page,
  parts: readonly GraphicPart[],
): boolean {
  const m = doc.module;
  let cached = listMembersByPage.get(page);
  if (cached?.revision !== page.revision) {
    const members = new Map<number, number[]>();
    const count = m.FPDFPage_CountObjects(page.pagePtr);
    for (let i = 0; i < count; i++) {
      const ptr = m.FPDFPage_GetObject(page.pagePtr, i);
      const key = ptr ? markListKey(m, ptr) : null;
      if (key === null) continue;
      const list = members.get(key);
      if (list) list.push(ptr);
      else members.set(key, [ptr]);
    }
    cached = { revision: page.revision, members };
    listMembersByPage.set(page, cached);
  }
  const selected = new Set(parts.map((p) => p.ptr));
  return parts.some(({ ptr }) => {
    const key = markListKey(m, ptr);
    if (key === null) return false;
    return (cached.members.get(key) ?? []).some(
      (other) => !selected.has(other),
    );
  });
}

function blocked(
  doc: EditorDocument,
  blocker: Extract<GraphicAccessibility, { kind: "blocked" }>["blocker"],
): GraphicAccessibility {
  return { kind: "blocked", blocker, documentTagged: doc.treatAsTagged() };
}

/** A figure or formula drawn with shapes, as the review steps through it. */
export interface GraphicFigure {
  /** The first shape drawing it, which stands for the figure. */
  id: string;
  shapeIds: string[];
  pageIndex: number;
  bounds: PageRect;
  described: boolean;
  /** The file's element is marked decorative, which leaves it done. */
  decorative: boolean;
}

/**
 * The figures and formulas on `page` drawn with its shapes and nothing the
 * review already steps through: a figure holding an image or text is visited
 * there. Those that cannot take a description are left out. Shapes a form
 * draws count: describing changes the element, not their marks.
 */
export function graphicFigures(
  doc: EditorDocument,
  page: PageSnapshot,
): GraphicFigure[] {
  const byMcid = new Map<number, ShapeObjectSnapshot[]>();
  for (const shape of page.shapes) {
    if (shape.mcid === undefined || shape.artifact) continue;
    const group = byMcid.get(shape.mcid);
    if (group) group.push(shape);
    else byMcid.set(shape.mcid, [shape]);
  }
  if (byMcid.size === 0) return [];
  const structure = doc.structure(page.pageIndex);
  const blockOf = (mcid: number | undefined) =>
    mcid === undefined ? undefined : structure.block(mcid)?.key;
  const elsewhere = new Set(
    [...page.images, ...page.runs].map((o) => blockOf(o.mcid)),
  );
  const figures = new Map<string, GraphicFigure>();
  for (const [mcid, shapes] of byMcid) {
    const key = blockOf(mcid);
    if (
      key === undefined ||
      elsewhere.has(key) ||
      structure.describableType(mcid) === null
    )
      continue;
    const decorative = structure.decorative(mcid);
    if (!decorative && structure.cannotDescribe(mcid) !== null) continue;
    const described = Boolean(structure.alt(mcid)?.trim());
    const existing = figures.get(key);
    if (existing) {
      existing.shapeIds.push(...shapes.map((s) => s.id));
      existing.bounds = unionRects([
        existing.bounds,
        ...shapes.map((s) => s.bounds),
      ]);
      continue;
    }
    figures.set(key, {
      id: shapes[0].id,
      shapeIds: shapes.map((s) => s.id),
      pageIndex: page.pageIndex,
      bounds: unionRects(shapes.map((s) => s.bounds)),
      described,
      decorative,
    });
  }
  return [...figures.values()];
}

/** Shapes nearer than this, in points, are read as parts of one graphic. */
const LINK_GAP = 2;

/** Shapes the page draws that no element holds, read together as one graphic. */
export interface ShapeGroup {
  /** The first shape, which stands for the group. */
  id: string;
  shapeIds: string[];
  pageIndex: number;
  bounds: PageRect;
  /** Every shape is an artifact; otherwise none is, and none is tagged. */
  decorative: boolean;
}

/** By page snapshot, which is new whenever the page's shapes or their tags change. */
const groupsByPage = new WeakMap<PageSnapshot, ShapeGroup[]>();

/**
 * The page's untagged shapes, and its decorative ones, in groups of shapes
 * that touch or are drawn in one marked-content sequence, so a table's rules
 * or a chart's paths are one item to tag rather than hundreds. Shapes covering a quarter of the page or more, such as a
 * background, are each a group of their own, or they would join everything
 * drawn over them. Untagged shapes TagGraphicCommand cannot retag are left
 * out before grouping, so they never take the shapes they touch with them:
 * they are tagged with the content they are drawn among.
 */
export function shapeGroups(
  doc: EditorDocument,
  page: PageSnapshot,
): ShapeGroup[] {
  const cached = groupsByPage.get(page);
  if (cached) return cached;
  const untagged: ShapeObjectSnapshot[] = [];
  const decorative: ShapeObjectSnapshot[] = [];
  for (const shape of page.shapes) {
    if (!shape.movable) continue;
    if (shape.artifact) decorative.push(shape);
    else if (ownedMcid(doc, shape) === undefined) untagged.push(shape);
  }
  const largeArea = (page.width * page.height) / 4;
  const pdfPage = doc.page(page.pageIndex);
  const listOf = (shape: ShapeObjectSnapshot) => {
    const object = pdfPage.findShape(shape.id);
    return object ? markListKey(doc.module, object.pdfiumObjPtr) : null;
  };
  const toGroup =
    (isDecorative: boolean) =>
    (shapes: ShapeObjectSnapshot[]): ShapeGroup => ({
      id: shapes[0].id,
      shapeIds: shapes.map((s) => s.id),
      pageIndex: page.pageIndex,
      bounds: unionRects(shapes.map((s) => s.bounds)),
      decorative: isDecorative,
    });
  const groups = [
    ...touching(retaggableUnits(doc, untagged, listOf), largeArea, listOf).map(
      toGroup(false),
    ),
    ...touching(decorative, largeArea, listOf).map(toGroup(true)),
  ];
  groupsByPage.set(page, groups);
  return groups;
}

/**
 * The shapes TagGraphicCommand can retag, a marked-content sequence at a
 * time: one drawn with content it cannot retag is dropped whole, and never
 * split to make the rest eligible. Every shape of a sequence is kept with it,
 * so any union of what is left can be retagged together.
 */
function retaggableUnits(
  doc: EditorDocument,
  shapes: readonly ShapeObjectSnapshot[],
  listOf: (shape: ShapeObjectSnapshot) => number | null,
): ShapeObjectSnapshot[] {
  const units = new Map<number | string, ShapeObjectSnapshot[]>();
  for (const shape of shapes) {
    const key = listOf(shape) ?? shape.id;
    const unit = units.get(key);
    if (unit) unit.push(shape);
    else units.set(key, [shape]);
  }
  return [...units.values()]
    .filter((unit) => retaggableGraphic(doc, unit) !== null)
    .flat();
}

/**
 * `shapes` split into groups that touch, within LINK_GAP, or share a mark
 * list (`listOf`), in their order. Swept left to right, so pages of thousands
 * of paths compare each only with those still open beside it.
 */
export function touching(
  shapes: readonly ShapeObjectSnapshot[],
  largeArea: number,
  listOf: (shape: ShapeObjectSnapshot) => number | null,
): ShapeObjectSnapshot[][] {
  const parent = shapes.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const firstOnList = new Map<number, number>();
  shapes.forEach((shape, i) => {
    const key = listOf(shape);
    if (key === null) return;
    const first = firstOnList.get(key);
    if (first === undefined) firstOnList.set(key, i);
    else parent[root(i)] = root(first);
  });
  const linkable = shapes
    .map((_, i) => i)
    .filter((i) => shapes[i].bounds.width * shapes[i].bounds.height < largeArea)
    .sort((a, b) => shapes[a].bounds.x - shapes[b].bounds.x);
  let open: number[] = [];
  for (const i of linkable) {
    const a = shapes[i].bounds;
    open = open.filter((j) => {
      const b = shapes[j].bounds;
      return b.x + b.width + LINK_GAP >= a.x;
    });
    for (const j of open) {
      const b = shapes[j].bounds;
      if (b.y <= a.y + a.height + LINK_GAP && a.y <= b.y + b.height + LINK_GAP)
        parent[root(i)] = root(j);
    }
    open.push(i);
  }
  const groups = new Map<number, ShapeObjectSnapshot[]>();
  shapes.forEach((shape, i) => {
    const key = root(i);
    const group = groups.get(key);
    if (group) group.push(shape);
    else groups.set(key, [shape]);
  });
  return [...groups.values()];
}

function unionRects(rects: readonly PageRect[]): PageRect {
  const left = Math.min(...rects.map((r) => r.x));
  const bottom = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const top = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: bottom, width: right - left, height: top - bottom };
}
