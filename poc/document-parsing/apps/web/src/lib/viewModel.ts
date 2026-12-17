import type { Block, ColorBy, StirlingDocument } from "../types";

export interface ViewOptions {
  colorBy: ColorBy;
  showOrder: boolean;
  showLabels: boolean;
  hidden: string[];
  orderKey: string | null;
}

export const DEFAULT_VIEW: ViewOptions = { colorBy: "type", showOrder: false, showLabels: true, hidden: [], orderKey: null };

// Overlay layers that are not block types but can be hidden from the legend.
export const LAYER_ACROFORM = "layer:acroform";
export const LAYER_HIDDEN = "layer:hidden-text";

function asIdList(v: unknown): string[] | null {
  const list = Array.isArray(v) ? v : Array.isArray((v as { blocks?: unknown })?.blocks) ? (v as { blocks: unknown[] }).blocks : null;
  if (!list) return null;
  const ids = list.map((x) => (typeof x === "string" ? x : (x as { id?: unknown })?.id)).filter((x): x is string => typeof x === "string");
  return ids.length ? ids : null;
}

// Named reading orders from order mode (run.compare.orders), each a list of block ids.
export function orderSequences(doc: StirlingDocument | null): Record<string, string[]> {
  const raw = doc?.run?.compare?.orders;
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    const ids = asIdList(v);
    if (ids) out[k] = ids;
  }
  return out;
}

export function blocksByPage(blocks: Block[]): Map<number, Block[]> {
  const map = new Map<number, Block[]>();
  for (const b of [...blocks].sort((a, z) => a.order - z.order)) {
    map.set(b.page, [...(map.get(b.page) ?? []), b]);
  }
  return map;
}

export function typeCounts(blocks: Block[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const b of blocks) counts.set(b.type, (counts.get(b.type) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export function engineCounts(blocks: Block[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const b of blocks) counts.set(b.engine ?? "unknown", (counts.get(b.engine ?? "unknown") ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

// Agreement between two orders: share of adjacent pairs they have in common.
export function orderAgreement(a: string[], b: string[]): number {
  if (a.length < 2 || b.length < 2) return 1;
  const pairs = new Set(b.slice(1).map((id, i) => `${b[i]}>${id}`));
  const hits = a.slice(1).filter((id, i) => pairs.has(`${a[i]}>${id}`)).length;
  return hits / (a.length - 1);
}
