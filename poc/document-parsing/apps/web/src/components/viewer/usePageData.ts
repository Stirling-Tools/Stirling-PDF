import { useMemo } from "react";
import { normalizeFacts, type FormFieldFact, type HiddenTextFact } from "../../lib/facts";
import { inReadingOrder } from "../../lib/geometry";
import { LAYER_ACROFORM, LAYER_HIDDEN, orderSequences, type ViewOptions } from "../../lib/viewModel";
import type { Block, StirlingDocument } from "../../types";

export interface PageData {
  blocks: Block[];
  orderBlocks: Block[];
  formFields: FormFieldFact[];
  hiddenText: HiddenTextFact[];
  route?: string;
}

const EMPTY: PageData = { blocks: [], orderBlocks: [], formFields: [], hiddenText: [] };

function byPage<T extends { page: number }>(items: T[], page: number): T[] {
  return items.filter((x) => x.page === page);
}

// Precomputes what each page draws so pages re-render only when their own data changes.
export function usePageData(doc: StirlingDocument | null, view: ViewOptions, pageCount: number): PageData[] {
  return useMemo(() => {
    if (!doc) return Array.from({ length: pageCount }, () => EMPTY);
    const hidden = new Set(view.hidden);
    const visible = doc.blocks.filter((b) => !hidden.has(b.type));
    const sequence = view.orderKey ? orderSequences(doc)[view.orderKey] : undefined;
    const ordered = inReadingOrder(visible, sequence);
    const facts = normalizeFacts(doc.facts);
    const fields = hidden.has(LAYER_ACROFORM) ? [] : facts.formFields.filter((f) => f.box);
    const hiddenText = hidden.has(LAYER_HIDDEN) ? [] : facts.hiddenText.filter((t) => t.box);
    return Array.from({ length: pageCount }, (_, i) => ({
      blocks: byPage(visible, i + 1),
      orderBlocks: byPage(ordered, i + 1),
      formFields: byPage(fields, i + 1),
      hiddenText: byPage(hiddenText, i + 1),
      route: doc.pages.find((p) => p.page === i + 1)?.route,
    }));
  }, [doc, view.hidden, view.orderKey, pageCount]);
}
