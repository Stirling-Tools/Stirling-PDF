import { useCallback, useEffect, useMemo, useState } from "react";
import i18n from "i18next";
import { useViewer } from "@editor/contexts/ViewerContext";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { SetReadingOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetReadingOrderCommand";
import { slicer } from "@editor/tools/pdfTextEditor/hooks/useBulkTagging";
import {
  ensurePageRead,
  publishAllPages,
} from "@editor/tools/pdfTextEditor/hooks/useDocumentLoader";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  canMoveUnit,
  type ReadingUnit,
} from "@editor/tools/pdfTextEditor/model/readingOrder";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import type { ReviewItem } from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import { revealOnPage } from "@editor/tools/pdfTextEditor/util/dom";
import { graphicFigures } from "@editor/tools/pdfTextEditor/util/graphicAccessibility";

/** What on the page shows a unit, which selecting it selects: for a form field, its AnnotationBox. */
export interface UnitTarget {
  kind: "text" | "image" | "graphic" | "formField";
  id: string;
}

/** A unit of the page's reading order as the list shows it. */
export interface ReadingOrderRow extends ReadingUnit {
  /** Its text on the page, empty for a figure drawn without any. */
  text: string;
  /** Null when nothing the editor can select shows it. */
  target: UnitTarget | null;
}

export interface ReadingOrderPage {
  pageIndex: number;
  open: boolean;
  /** Null while the page is closed or not read yet. */
  rows: ReadingOrderRow[] | null;
  /** False when the rows already read in the order the page lays them out; true while that is not known. */
  canOrderByLayout: boolean;
}

export interface ReadingOrderControl {
  pages: ReadingOrderPage[];
  /** The row holding the selection; null for none. */
  selectedKey: string | null;
  /** True while every page is being ordered, when no order can be changed. */
  busy: boolean;
  /** Opens or closes a page's rows, reading the page first. */
  toggle: (pageIndex: number) => void;
  /** Does nothing where canMoveUnit refuses the move. */
  move: (pageIndex: number, from: number, to: number) => void;
  /** Reads the page first if need be. */
  orderByLayout: (pageIndex: number) => void;
  /** Reads every page, behind the loading overlay, and orders each as one undo step. */
  orderAllByLayout: () => void;
  select: (pageIndex: number, row: ReadingOrderRow) => void;
}

interface PageOrder {
  rows: ReadingOrderRow[];
  layout: string[];
}

/** Whether the review can show `doc`'s reading order: only tagged content has one to set. */
export function canEditReadingOrder(doc: EditorDocument): boolean {
  return doc.treatAsTagged() && doc.canSetReadingOrder();
}

/**
 * The document's reading order, page by page. The page the review is on (the
 * selected item's, or else the one in view) is open; the user opens and
 * closes the others. Null while `shown` is false, or when the file's tags
 * cannot be ordered: open pages are rebuilt on every page change.
 */
export function useReadingOrder(
  store: EditorStore,
  state: EditorViewState,
  current: ReviewItem | null,
  shown: boolean,
): ReadingOrderControl | null {
  const viewerPage = useViewerPage();
  const currentPage = current?.pageIndex ?? viewerPage;
  const doc =
    shown && store.document?.canSetReadingOrder() ? store.document : null;
  const [toggled, setToggled] = useState<ReadonlyMap<number, boolean>>(
    () => new Map(),
  );
  const isOpen = useCallback(
    (pageIndex: number) => toggled.get(pageIndex) ?? pageIndex === currentPage,
    [toggled, currentPage],
  );

  const orders = useMemo(() => {
    const byPage = new Map<number, PageOrder>();
    if (!doc) return byPage;
    for (const page of state.pages) {
      if (!isOpen(page.pageIndex) || !doc.pageRead(page.pageIndex)) continue;
      byPage.set(page.pageIndex, pageOrder(doc, page));
    }
    return byPage;
    // state.pages is new whenever a page is read or edited.
  }, [doc, state.pages, isOpen]);

  useEffect(() => {
    if (!doc) return;
    for (const { pageIndex } of state.pages) {
      if (isOpen(pageIndex) && !doc.pageRead(pageIndex)) {
        ensurePageRead(store, pageIndex);
      }
    }
  }, [doc, store, state.pages, isOpen]);

  const toggle = useCallback(
    (pageIndex: number) =>
      setToggled((previous) =>
        new Map(previous).set(pageIndex, !isOpen(pageIndex)),
      ),
    [isOpen],
  );

  const move = useCallback(
    (pageIndex: number, from: number, to: number) => {
      const order = orders.get(pageIndex);
      if (
        !order ||
        store.getState().loading ||
        !canMoveUnit(order.rows, from, to)
      ) {
        return;
      }
      const keys = order.rows.map((row) => row.key);
      const [moved] = keys.splice(from, 1);
      keys.splice(to, 0, moved);
      store.dispatch(new SetReadingOrderCommand(pageIndex, keys));
    },
    [orders, store],
  );

  const orderByLayout = useCallback(
    (pageIndex: number) => orderPageByLayout(store, pageIndex),
    [store],
  );

  const orderAllByLayout = useCallback(
    () => void orderAllPagesByLayout(store),
    [store],
  );

  const select = useCallback(
    (pageIndex: number, row: ReadingOrderRow) => {
      // The page open now stays open, so the row clicked does not move away
      // from under the pointer as the selection opens its own page.
      if (pageIndex !== currentPage) {
        setToggled((previous) => new Map(previous).set(currentPage, true));
      }
      selectUnit(store, pageIndex, row);
    },
    [store, currentPage],
  );

  if (!doc) return null;
  return {
    pages: state.pages.map(({ pageIndex }) => {
      const order = orders.get(pageIndex);
      return {
        pageIndex,
        open: isOpen(pageIndex),
        rows: order?.rows ?? null,
        canOrderByLayout: !order || !inOrder(order),
      };
    }),
    selectedKey: selectedKey(orders, state.pages, current),
    busy: state.loading,
    toggle,
    move,
    orderByLayout,
    orderAllByLayout,
    select,
  };
}

function pageOrder(doc: EditorDocument, page: PageSnapshot): PageOrder {
  return {
    rows: readingOrderRows(doc.readingOrder(page.pageIndex) ?? [], page),
    layout: doc.layoutReadingOrder(page.pageIndex) ?? [],
  };
}

function inOrder({ rows, layout }: PageOrder): boolean {
  return sameOrder(
    layout,
    rows.map((row) => row.key),
  );
}

function sameOrder(
  layout: readonly string[],
  keys: readonly string[],
): boolean {
  return layout.every((key, i) => key === keys[i]);
}

function orderPageByLayout(store: EditorStore, pageIndex: number): void {
  if (store.getState().loading) return;
  ensurePageRead(store, pageIndex);
  const doc = store.document;
  const keys = doc?.readingOrder(pageIndex)?.map((unit) => unit.key);
  const layout = doc?.layoutReadingOrder(pageIndex);
  if (keys && layout && !sameOrder(layout, keys)) {
    store.dispatch(new SetReadingOrderCommand(pageIndex, layout));
  }
}

/**
 * Read every page behind the loading overlay, a slice at a time so its
 * progress paints, and give each the order its layout reads in, as one undo
 * step. Every page ordered is put back when one fails.
 */
export async function orderAllPagesByLayout(store: EditorStore): Promise<void> {
  const doc = store.document;
  if (!doc || store.getState().loading) return;
  const pageIndices = store.getState().pages.map((p) => p.pageIndex);
  const stage = i18n.t(
    "pdfTextEditor.review.readingOrder.ordering",
    "Ordering pages",
  );
  const applied: SetReadingOrderCommand[] = [];
  store.setLoading(true);
  try {
    const slices = slicer(() => store.document === doc);
    for (const [done, pageIndex] of pageIndices.entries()) {
      const total = pageIndices.length;
      if (
        !(await slices(() =>
          store.setProgress({ stage, current: done, total }),
        ))
      ) {
        return;
      }
      const page = doc.page(pageIndex);
      if (!page.loaded) {
        PdfiumTextReader.populate(doc, page, store.groupingMode);
      }
      const keys = doc.readingOrder(pageIndex)?.map((unit) => unit.key);
      const layout = doc.layoutReadingOrder(pageIndex);
      if (!keys || !layout || sameOrder(layout, keys)) {
        continue;
      }
      const command = new SetReadingOrderCommand(pageIndex, layout);
      command.apply(doc);
      applied.push(command);
    }
    publishAllPages(store);
    if (applied.length > 0) {
      store.recordApplied(
        applied.length === 1 ? applied[0] : new CompositeCommand(applied),
      );
    }
  } catch (err) {
    for (const command of applied.reverse()) command.revert(doc);
    publishAllPages(store);
    store.setError(err instanceof Error ? err.message : String(err));
  } finally {
    if (store.document === doc) store.setLoading(false);
  }
}

/** Each unit with its text and what on the page shows it first. */
export function readingOrderRows(
  units: readonly ReadingUnit[],
  page: PageSnapshot,
): ReadingOrderRow[] {
  const shown = new Map<number, UnitTarget>();
  const texts = new Map<number, string[]>();
  for (const run of page.runs) {
    if (run.mcid === undefined || run.inForm) continue;
    if (!shown.has(run.mcid)) shown.set(run.mcid, { kind: "text", id: run.id });
    texts.set(run.mcid, [...(texts.get(run.mcid) ?? []), run.text]);
  }
  for (const image of page.images) {
    if (image.mcid === undefined || image.inForm || shown.has(image.mcid)) {
      continue;
    }
    shown.set(image.mcid, { kind: "image", id: image.id });
  }
  for (const shape of page.shapes) {
    if (shape.mcid === undefined || !shape.movable || shown.has(shape.mcid)) {
      continue;
    }
    shown.set(shape.mcid, { kind: "graphic", id: shape.id });
  }
  const fields = new Map<number, UnitTarget>();
  for (const box of page.annotations ?? []) {
    if (box.kind === "widget") {
      fields.set(box.index, { kind: "formField", id: box.id });
    }
  }
  return units.map((unit) => ({
    ...unit,
    text: unit.mcids
      .flatMap((mcid) => texts.get(mcid) ?? [])
      .join(" ")
      .replace(/\s+/g, " ")
      .trim(),
    target:
      [
        ...unit.mcids.map((mcid) => shown.get(mcid)),
        ...unit.widgets.map((index) => fields.get(index)),
      ].find((target) => target) ?? null,
  }));
}

function selectedKey(
  orders: ReadonlyMap<number, PageOrder>,
  pages: readonly PageSnapshot[],
  current: ReviewItem | null,
): string | null {
  const page = current && pages[current.pageIndex];
  const rows = current && orders.get(current.pageIndex)?.rows;
  if (!page || !rows) return null;
  if (current.kind === "formField") {
    const box = page.annotations?.find((each) => each.id === current.id);
    if (!box) return null;
    return rows.find((row) => row.widgets.includes(box.index))?.key ?? null;
  }
  const mcid =
    page.runs.find((run) => run.id === current.id)?.mcid ??
    page.images.find((image) => image.id === current.id)?.mcid ??
    page.shapes.find((shape) => shape.id === current.id)?.mcid;
  if (mcid === undefined) return null;
  return rows.find((row) => row.mcids.includes(mcid))?.key ?? null;
}

function selectUnit(
  store: EditorStore,
  pageIndex: number,
  { target }: ReadingOrderRow,
): void {
  if (!target) return;
  if (target.kind === "text") store.selection.selectOne(target.id);
  else if (target.kind === "image") store.selection.selectImage(target.id);
  else if (target.kind === "formField") {
    store.selection.selectAnnotation(target.id);
  } else {
    store.selection.selectMany(
      [],
      false,
      [],
      figureShapes(store, pageIndex, target.id),
    );
  }
  const testId = {
    text: "pdf-editor-run",
    image: "pdf-editor-image",
    graphic: "pdf-editor-shape",
    formField: "pdf-editor-annot",
  }[target.kind];
  // A page not mounted yet has no overlay until React commits it.
  window.requestAnimationFrame(() =>
    revealOnPage(
      document.querySelector(
        `[data-testid="${CSS.escape(`${testId}-${target.id}`)}"]`,
      ),
      pageIndex,
    ),
  );
}

/** Every shape of the figure shape `shapeId` is part of, which the review selects as one item. */
function figureShapes(
  store: EditorStore,
  pageIndex: number,
  shapeId: string,
): string[] {
  const doc = store.document;
  const page = store.getState().pages[pageIndex];
  const figure =
    doc && page
      ? graphicFigures(doc, page).find((f) => f.shapeIds.includes(shapeId))
      : undefined;
  return figure?.shapeIds ?? [shapeId];
}

/** The page index the viewer shows. */
function useViewerPage(): number {
  const { getScrollState, registerImmediateScrollUpdate } = useViewer();
  const [page, setPage] = useState(() => getScrollState().currentPage);
  useEffect(
    () => registerImmediateScrollUpdate((currentPage) => setPage(currentPage)),
    [registerImmediateScrollUpdate],
  );
  return Math.max(0, page - 1);
}
