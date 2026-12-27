import { useCallback, useEffect, useMemo } from "react";
import { readAllPagesInBackground } from "@editor/tools/pdfTextEditor/hooks/useDocumentLoader";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { SelectionState } from "@editor/tools/pdfTextEditor/types";
import {
  accessibilityProgress,
  graphicHolding,
  nextTodo,
  previousTodo,
  type AccessibilityProgress,
  type ReviewItem,
} from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import { revealOnPage } from "@editor/tools/pdfTextEditor/util/dom";
import {
  reviewCard,
  reviewItemElement,
  scrollItemToCard,
  holdCardWhileStepping,
} from "@editor/tools/pdfTextEditor/util/reviewCardScroll";

export interface ReviewProgress extends AccessibilityProgress {
  /** The selected item, when exactly one text block, image, form field or comment is selected. */
  current: ReviewItem | null;
  /** The next item still to do after the selection, or null when none is left. */
  next: ReviewItem | null;
  /** The item still to do before the selection, or null when none is left. */
  previous: ReviewItem | null;
  /** 1-based place of the selection among the items still to do; null when it is not one of them. */
  todoPosition: number | null;
  /** How many items are still to do. */
  todoCount: number;
  /** Selects `item` and scrolls it into view. */
  select: (item: ReviewItem) => void;
}

const EMPTY: AccessibilityProgress = {
  items: [],
  done: 0,
  total: 0,
  complete: true,
};

/**
 * Tagging progress across every page: scoring only the pages the viewer has read
 * would jump as the user scrolls. Reads every page in the background while mounted.
 */
export function useAccessibilityProgress(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
): ReviewProgress {
  const doc = store.document;
  useEffect(() => {
    if (!state.hasDocument) return;
    return readAllPagesInBackground(store);
  }, [state.hasDocument, store]);

  // A comment's tagging depends on the PDF/UA claim, which changes no page.
  const progress = useMemo(
    () => (doc ? accessibilityProgress(doc, state.pages) : EMPTY),
    [doc, state.pages, state.conformanceClaim],
  );

  const current = useMemo(
    () => selectedItem(progress.items, selection),
    [progress.items, selection],
  );
  const currentId =
    current?.id ??
    graphicHolding(progress.items, selection.shapeIds)?.id ??
    selectedId(selection);
  const next = useMemo(
    () => nextTodo(progress.items, currentId),
    [progress.items, currentId],
  );
  const previous = useMemo(
    () => previousTodo(progress.items, currentId),
    [progress.items, currentId],
  );
  const todos = useMemo(
    () => progress.items.filter((i) => i.status === "todo"),
    [progress.items],
  );
  const at = todos.findIndex((i) => i.id === currentId);
  const select = useCallback(
    (item: ReviewItem) => selectReviewItem(store, item),
    [store],
  );
  return {
    ...progress,
    current,
    next,
    previous,
    todoPosition: at === -1 ? null : at + 1,
    todoCount: todos.length,
    select,
  };
}

/** Selects `item` and brings it on screen: level with the review card while it is open, else centred. */
export function selectReviewItem(store: EditorStore, item: ReviewItem): void {
  if (reviewCard.open) holdCardWhileStepping();
  switch (item.kind) {
    case "text":
      store.selection.selectOne(item.id);
      break;
    case "image":
      store.selection.selectImage(item.id);
      break;
    case "graphic":
      store.selection.selectMany([], false, [], item.shapeIds ?? [item.id]);
      break;
    case "formField":
    case "comment":
      store.selection.selectAnnotation(item.id);
      break;
  }
  // The page may mount only after the reveal scrolls it near the screen.
  window.requestAnimationFrame(() =>
    reviewCard.open
      ? scrollItemToCard(item)
      : revealOnPage(reviewItemElement(item), item.pageIndex),
  );
}

/** The item the selection is: one text block or image, or every shape of one graphic. */
function selectedItem(
  items: readonly ReviewItem[],
  selection: SelectionState,
): ReviewItem | null {
  const id = selectedId(selection);
  if (id !== null) return items.find((i) => i.id === id) ?? null;
  const { runIds, imageIds, shapeIds } = selection;
  if (runIds.length > 0 || imageIds.length > 0 || shapeIds.length === 0) {
    return null;
  }
  const chosen = new Set(shapeIds);
  return (
    items.find(
      (i) =>
        i.kind === "graphic" &&
        i.shapeIds?.length === chosen.size &&
        i.shapeIds.every((s) => chosen.has(s)),
    ) ?? null
  );
}

function selectedId(selection: SelectionState): string | null {
  if (selection.annotationId !== null) return selection.annotationId;
  const count = selection.runIds.length + selection.imageIds.length;
  if (count !== 1) return null;
  return selection.runIds[0] ?? selection.imageIds[0] ?? null;
}
