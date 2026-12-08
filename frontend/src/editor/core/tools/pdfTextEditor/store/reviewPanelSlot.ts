import { useSyncExternalStore } from "react";

/**
 * A place in the accessibility tool panel that the review portals into. Module state
 * because the panel and the review mount in separate trees; `attach` is a callback
 * ref, so the slot clears when the panel unmounts.
 */
export interface ReviewPanelSlot {
  attach(element: HTMLElement | null): void;
  subscribe(listener: () => void): () => void;
  get(): HTMLElement | null;
}

function createReviewPanelSlot(): ReviewPanelSlot {
  let slot: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    attach(element) {
      if (slot === element) return;
      slot = element;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => slot,
  };
}

/** Where the review shows what it knows about the whole document. */
export const reviewPanelSlot = createReviewPanelSlot();

/** The bottom of the panel, where the review pins undo, redo and Save. */
export const reviewActionsSlot = createReviewPanelSlot();

export function useReviewPanelSlot(
  slot: ReviewPanelSlot = reviewPanelSlot,
): HTMLElement | null {
  return useSyncExternalStore(slot.subscribe, slot.get);
}
