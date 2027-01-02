import { createContext, useContext, useSyncExternalStore } from "react";
import type { SeenCrop } from "@editor/components/pageTracks/pageCrop";

/**
 * The crop a selected page is being dragged to, as seen on screen, while the
 * drag lasts: every other selected page shows it too, as the drag commits to
 * all of them. Kept
 * outside React state so a pointer move re-renders only the selected frames,
 * not every tile in the workspace.
 */
export interface CropPreviewStore {
  get: () => SeenCrop | null;
  set: (crop: SeenCrop | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createCropPreviewStore(): CropPreviewStore {
  let current: SeenCrop | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (crop) => {
      if (crop === current) return;
      current = crop;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const CropPreviewContext = createContext<CropPreviewStore | null>(null);

const noSubscription = () => () => {};
const nothing = () => null;

/** The selection's in-progress crop, for a selected page; always null for one that is not. */
export function useSelectionCropPreview(selected: boolean): SeenCrop | null {
  const store = useContext(CropPreviewContext);
  const active = selected && store;
  return useSyncExternalStore(
    active ? store.subscribe : noSubscription,
    active ? store.get : nothing,
  );
}

export function useCropPreviewStore(): CropPreviewStore | null {
  return useContext(CropPreviewContext);
}
