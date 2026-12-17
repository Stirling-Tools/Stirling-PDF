import { tableModel } from "../tables";
import type { Block, Box, StirlingDocument } from "../../types";
import { norm, unionBoxes, words } from "./text";

export type ChangeKind = "added" | "removed" | "changed" | "moved";

export interface Change {
  kind: ChangeKind;
  a?: { block: string; page: number; box?: Box; text: string };
  b?: { block: string; page: number; box?: Box; text: string };
  detail?: string;
}

// Dice coefficient on word multisets: 1 for equal text, 0 for nothing shared.
export function similarity(x: string, y: string): number {
  const a = words(x), b = words(y);
  if (!a.length && !b.length) return 1;
  const pool = new Map<string, number>();
  a.forEach((w) => pool.set(w, (pool.get(w) ?? 0) + 1));
  let shared = 0;
  for (const w of b) if ((pool.get(w) ?? 0) > 0) (pool.set(w, pool.get(w)! - 1), shared++);
  return (2 * shared) / (a.length + b.length);
}

interface Unit {
  id: string;
  page: number;
  box?: Box;
  text: string;
  weight: number;
}

// Greedy best-first pairing above a threshold; ids are positional, so text decides.
function pair(as: Unit[], bs: Unit[], min = 0.5): Array<[number, number, number]> {
  const all: Array<[number, number, number]> = [];
  as.forEach((a, i) => bs.forEach((b, j) => all.push([i, j, similarity(a.text, b.text)])));
  all.sort((x, y) => y[2] - x[2] || Math.abs(x[0] - x[1]) - Math.abs(y[0] - y[1]));
  const ua = new Set<number>(), ub = new Set<number>(), out: Array<[number, number, number]> = [];
  for (const [i, j, s] of all) {
    if (s < min || ua.has(i) || ub.has(j)) continue;
    ua.add(i), ub.add(j), out.push([i, j, s]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

// Heaviest increasing run of b-indices: pairs outside it changed order, so they moved.
function keptByOrder(pairs: Array<[number, number, number]>, weight: (i: number) => number): Set<number> {
  const best = pairs.map((p, k) => ({ w: weight(p[0]), prev: -1, k }));
  for (let k = 0; k < pairs.length; k++)
    for (let m = 0; m < k; m++)
      if (pairs[m][1] < pairs[k][1] && best[m].w + weight(pairs[k][0]) > best[k].w) best[k] = { w: best[m].w + weight(pairs[k][0]), prev: m, k };
  let at = best.reduce((x, y) => (y.w > x.w ? y : x), { w: -1, prev: -1, k: -1 }).k;
  const kept = new Set<number>();
  while (at >= 0) (kept.add(pairs[at][0]), (at = best[at].prev));
  return kept;
}

const ref = (u: Unit) => ({ block: u.id, page: u.page, box: u.box, text: u.text });

function diffUnits(as: Unit[], bs: Unit[], withMoves: boolean): Change[] {
  const pairs = pair(as, bs);
  const kept = withMoves ? keptByOrder(pairs, (i) => as[i].weight) : new Set(pairs.map((p) => p[0]));
  const out: Change[] = [];
  for (const [i, j, s] of pairs) {
    if (!kept.has(i)) out.push({ kind: "moved", a: ref(as[i]), b: ref(bs[j]), detail: s < 1 ? "moved and edited" : undefined });
    else if (s < 1 || norm(as[i].text) !== norm(bs[j].text)) out.push({ kind: "changed", a: ref(as[i]), b: ref(bs[j]) });
  }
  as.forEach((u, i) => pairs.some((p) => p[0] === i) || out.push({ kind: "removed", a: ref(u) }));
  bs.forEach((u, j) => pairs.some((p) => p[1] === j) || out.push({ kind: "added", b: ref(u) }));
  return out;
}

function rows(b: Block): Unit[] {
  return tableModel(b.cells ?? []).grid.map((row, r) => {
    const cells = row.filter(Boolean);
    return { id: `${b.id} row ${r}`, page: b.page, box: unionBoxes(cells.map((c) => c!.box)), text: cells.map((c) => c!.text).join(" | "), weight: 1 };
  });
}

const units = (doc: StirlingDocument) =>
  [...doc.blocks].sort((a, b) => a.page - b.page || a.order - b.order).map((b) => ({ id: b.id, page: b.page, box: b.box, text: b.text, weight: b.text.length, block: b }));

// Block-level diff; paired tables are diffed again row by row so one removed line is one change.
export function diffDocs(a: StirlingDocument, b: StirlingDocument): Change[] {
  const ua = units(a), ub = units(b);
  const top = diffUnits(ua, ub, true);
  const out: Change[] = [];
  for (const c of top) {
    const ta = c.a && ua.find((u) => u.id === c.a!.block)?.block;
    const tb = c.b && ub.find((u) => u.id === c.b!.block)?.block;
    if (c.kind === "changed" && ta?.type === "table" && tb?.type === "table") out.push(...diffUnits(rows(ta), rows(tb), false));
    else out.push(c);
  }
  return out;
}
