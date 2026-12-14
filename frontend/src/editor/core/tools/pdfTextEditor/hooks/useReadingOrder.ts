import { useCallback, useEffect, useMemo, useState } from "react";
import { useViewer } from "@editor/contexts/ViewerContext";
import { SetReadingOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetReadingOrderCommand";
import type { ReadingUnit } from "@editor/tools/pdfTextEditor/model/readingOrder";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import type { ReviewItem } from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import { revealOnPage } from "@editor/tools/pdfTextEditor/util/dom";

/** What on the page shows a unit, which selecting it selects. */
export interface UnitTarget {
  kind: "text" | "image" | "graphic";
  id: string;
}

/** A unit of the page's reading order as the list shows it. */
export interface ReadingOrderRow extends ReadingUnit {
  /** Its text on the page, empty for a figure drawn without any. */
  text: string;
  /** Null when nothing the editor can select shows it. */
  target: UnitTarget | null;
}

export interface ReadingOrderControl {
  pageIndex: number;
  rows: ReadingOrderRow[];
  /** The row holding the selection; null for none. */
  selectedKey: string | null;
  /** False when the units already read in the order the page lays them out. */
  canOrderByLayout: boolean;
  move: (from: number, to: number) => void;
  orderByLayout: () => void;
  select: (row: ReadingOrderRow) => void;
}

/**
 * The reading order of the page the review is on: the selected item's, or
 * else the one in view. Null when that page's tags cannot be ordered, or
 * `shown` is false: it is rebuilt on every page change.
 */
export function useReadingOrder(
  store: EditorStore,
  state: EditorViewState,
  current: ReviewItem | null,
  shown: boolean,
): ReadingOrderControl | null {
  const viewerPage = useViewerPage();
  const pageIndex = current?.pageIndex ?? viewerPage;
  const page = state.pages[pageIndex];
  const doc = store.document;

  const order = useMemo(() => {
    if (!shown || !doc || !page) return null;
    const units = doc.readingOrder(pageIndex);
    if (!units) return null;
    const layout = doc.layoutReadingOrder(pageIndex) ?? [];
    const keys = units.map((unit) => unit.key);
    return {
      rows: readingOrderRows(units, page),
      canOrderByLayout: layout.some((key, i) => key !== keys[i]),
      layout,
    };
    // page is new whenever the page is read or edited.
  }, [shown, doc, page, pageIndex]);

  const move = useCallback(
    (from: number, to: number) => {
      if (!order || from === to) return;
      const keys = order.rows.map((row) => row.key);
      const [moved] = keys.splice(from, 1);
      keys.splice(to, 0, moved);
      store.dispatch(new SetReadingOrderCommand(pageIndex, keys));
    },
    [order, pageIndex, store],
  );

  const orderByLayout = useCallback(() => {
    if (order?.canOrderByLayout) {
      store.dispatch(new SetReadingOrderCommand(pageIndex, order.layout));
    }
  }, [order, pageIndex, store]);

  const select = useCallback(
    (row: ReadingOrderRow) => selectUnit(store, pageIndex, row),
    [store, pageIndex],
  );

  if (!order) return null;
  return {
    pageIndex,
    rows: order.rows,
    selectedKey: selectedRow(order.rows, page, current)?.key ?? null,
    canOrderByLayout: order.canOrderByLayout,
    move,
    orderByLayout,
    select,
  };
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
  return units.map((unit) => ({
    ...unit,
    text: unit.mcids
      .flatMap((mcid) => texts.get(mcid) ?? [])
      .join(" ")
      .replace(/\s+/g, " ")
      .trim(),
    target:
      unit.mcids.map((mcid) => shown.get(mcid)).find((target) => target) ??
      null,
  }));
}

function selectedRow(
  rows: readonly ReadingOrderRow[],
  page: PageSnapshot,
  current: ReviewItem | null,
): ReadingOrderRow | null {
  if (!current || current.pageIndex !== page.pageIndex) return null;
  const mcid =
    page.runs.find((run) => run.id === current.id)?.mcid ??
    page.images.find((image) => image.id === current.id)?.mcid ??
    page.shapes.find((shape) => shape.id === current.id)?.mcid;
  if (mcid === undefined) return null;
  return rows.find((row) => row.mcids.includes(mcid)) ?? null;
}

function selectUnit(
  store: EditorStore,
  pageIndex: number,
  { target }: ReadingOrderRow,
): void {
  if (!target) return;
  if (target.kind === "text") store.selection.selectOne(target.id);
  else if (target.kind === "image") store.selection.selectImage(target.id);
  else store.selection.selectMany([], false, [], [target.id]);
  const testId = {
    text: "pdf-editor-run",
    image: "pdf-editor-image",
    graphic: "pdf-editor-shape",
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
