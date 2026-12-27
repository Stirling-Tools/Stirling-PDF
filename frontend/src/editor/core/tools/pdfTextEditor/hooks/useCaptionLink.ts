import { useMemo } from "react";
import { selectReviewItem } from "@editor/tools/pdfTextEditor/hooks/useAccessibilityProgress";
import type {
  ContentRef,
  EditorDocument,
} from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  PageSnapshot,
  SelectionState,
} from "@editor/tools/pdfTextEditor/types";
import { reviewItems } from "@editor/tools/pdfTextEditor/util/accessibilityProgress";

/** Where the selected caption's Figure or Table is, or the selected Figure or Table's caption, and a way to go there. */
export interface CaptionLink {
  to: "figure" | "table" | "caption";
  onGo: () => void;
}

/**
 * A link from the selected Caption to what it captions, or from the selected
 * Figure or Table to its Caption. Null for any other selection, and when the
 * other end is on a page not yet read.
 */
export function useCaptionLink(
  store: EditorStore,
  state: EditorViewState,
  selection: SelectionState,
): CaptionLink | null {
  return useMemo(() => {
    const doc = store.document;
    const selected = doc && selectedContent(state.pages, selection);
    if (!doc || !selected) return null;
    const holder = doc.holderOfCaption(selected.pageIndex, selected.mcid);
    if (holder) {
      const to = doc.table(holder.pageIndex, holder.mcid) ? "table" : "figure";
      return linkTo(store, doc, state.pages, holder, to);
    }
    const caption = doc.captionOfHolder(selected.pageIndex, selected.mcid);
    return caption ? linkTo(store, doc, state.pages, caption, "caption") : null;
  }, [store, state.pages, selection]);
}

function selectedContent(
  pages: readonly PageSnapshot[],
  selection: SelectionState,
): ContentRef | null {
  const runId = selection.runIds[0];
  const imageId = selection.imageIds[0];
  for (const page of pages) {
    const found =
      page.runs.find((run) => run.id === runId) ??
      page.images.find((image) => image.id === imageId);
    if (found?.mcid !== undefined) {
      return { pageIndex: page.pageIndex, mcid: found.mcid };
    }
  }
  return null;
}

function linkTo(
  store: EditorStore,
  doc: EditorDocument,
  pages: readonly PageSnapshot[],
  target: ContentRef,
  to: CaptionLink["to"],
): CaptionLink | null {
  const page = pages.find((p) => p.pageIndex === target.pageIndex);
  const structure = doc.structure(target.pageIndex);
  const block = structure.block(target.mcid)?.key;
  const inBlock = (mcid: number | undefined) =>
    mcid !== undefined && structure.block(mcid)?.key === block;
  const run = page?.runs.find((r) => inBlock(r.mcid))?.id;
  // A caption is reviewed as its text; an image in one is not an item.
  const image =
    to === "caption"
      ? undefined
      : page?.images.find((i) => inBlock(i.mcid))?.id;
  const id = image ?? run;
  if (!id) return null;
  return {
    to,
    onGo: () => {
      const items = reviewItems(doc, store.getState().pages);
      const item = items.find((i) => i.id === id);
      if (item) selectReviewItem(store, item);
    },
  };
}
