/**
 * Put a page's reading units (StructureNodes.readingUnit) in the order the
 * session gives them, moving as few as it can: the longest run already in
 * order stays where it is, and each of the rest moves to just after the unit
 * read before it (or, ahead of that run, just before it).
 */
import {
  elementKids,
  type ParentTreeWriter,
} from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  indirectRef,
  referencedObject,
  setDictEntry,
  type RawPdf,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { holderKey } from "@editor/tools/pdfTextEditor/pdfdoc/readLinks";
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

/** Content a unit owns on the page, by MCID. */
export interface McidRef {
  mcid: number;
}

/** A unit by what it holds on the page: content, or a widget annotation (by object number) its Form element holds. */
export type UnitRef = McidRef | { annotation: number };

export interface UnitOrder {
  pageIndex: number;
  /**
   * The units in the order to read them. A unit already named is passed
   * over. A unit that cannot move keeps its place, and no other is moved
   * past it.
   */
  units: readonly UnitRef[];
}

/**
 * Write each order, reading elements through `parentTree` so it finds those
 * the save added. Bodies are written to `bodies`. Returns why an order could
 * not be written, by index; the caller must then discard everything.
 */
export function orderElements(
  pdf: RawPdf,
  treeRoot: number,
  nodes: StructureNodes,
  bodies: Map<number, string>,
  parentTree: ParentTreeWriter,
  orders: readonly UnitOrder[],
): Map<number, string> {
  const failed = new Map<number, string>();
  const tree = new TreeEditor(pdf, treeRoot, nodes, bodies);
  for (const [index, order] of orders.entries()) {
    const runs = orderedRuns(pdf, treeRoot, nodes, parentTree, order);
    const reason = typeof runs === "string" ? runs : tree.orderRuns(runs);
    if (reason) failed.set(index, reason);
  }
  return failed;
}

/**
 * The units `order` names, in runs parted by content of units that cannot
 * move. Each run is ordered on its own: ordered together, a unit could be
 * moved past one that keeps its place.
 */
function orderedRuns(
  pdf: RawPdf,
  treeRoot: number,
  nodes: StructureNodes,
  parentTree: ParentTreeWriter,
  { pageIndex, units }: UnitOrder,
): number[][] | string {
  const runs: number[][] = [[]];
  const named = new Set<number>();
  for (const ref of units) {
    const owner =
      "mcid" in ref
        ? parentTree.owner(pageIndex, ref.mcid)
        : annotationHolder(pdf, treeRoot, ref.annotation);
    if (owner === null) return "no structure element owns a unit's content";
    const unit = nodes.readingUnit(owner);
    if (unit === null) runs.push([]);
    else if (!named.has(unit)) {
      named.add(unit);
      runs.at(-1)!.push(unit);
    }
  }
  return runs;
}

/** The element annotation `num`'s /StructParent names; null for none. */
function annotationHolder(
  pdf: RawPdf,
  treeRoot: number,
  num: number,
): number | null {
  const body = pdf.objectBody(num);
  const holder = body === null ? null : holderKey(pdf, body, treeRoot);
  return holder === null ? null : Number(holder);
}

/** An element's /K entries, and the object each references (null for marked content). */
interface Kids {
  texts: string[];
  refs: (number | null)[];
}

/**
 * Moves elements among their parents' kids, reading each body as the save
 * leaves it. Kids and parents are read once and kept as moves change them,
 * and a parent's /K is written once per order (orderRuns): the Document
 * element can hold every block in the file, and rewriting its /K for each
 * move made a save of a long document take as long as its pages squared.
 */
class TreeEditor {
  private readonly kidsOf = new Map<number, Kids | null>();
  private readonly parents = new Map<number, number | null>();
  /** Elements whose kids moves changed, not yet written to `bodies`. */
  private readonly changed = new Set<number>();

  constructor(
    private readonly pdf: RawPdf,
    private readonly treeRoot: number,
    private readonly nodes: StructureNodes,
    private readonly bodies: Map<number, string>,
  ) {}

  /** Order each run (see order), then write what moved; why not when it cannot. */
  orderRuns(runs: readonly (readonly number[])[]): string | null {
    for (const units of runs) {
      const reason = this.order(units);
      if (reason) return reason;
    }
    for (const num of this.changed) {
      const kids = this.kidsOf.get(num)!.texts.join(" ");
      const body = setDictEntry(this.body(num), "K", `[${kids}]`);
      if (!body) return "a unit's parent cannot be written";
      this.bodies.set(num, body);
    }
    this.changed.clear();
    return null;
  }

  /** Make `units` read in the order given; why not when it cannot. */
  private order(units: readonly number[]): string | null {
    const paths = new Map<number, number[]>();
    for (const unit of units) {
      const path = this.pathFromRoot(unit);
      if (!path) return "a unit's place in the tree cannot be read";
      paths.set(unit, path);
    }
    const byTree = [...units].sort((a, b) =>
      this.compareTreeOrder(paths.get(a)!, paths.get(b)!),
    );
    const kept = longestInOrder(units.map((unit) => byTree.indexOf(unit)));
    const firstKept = units.findIndex((_, i) => kept.has(i));
    for (const [i, unit] of units.entries()) {
      if (kept.has(i)) continue;
      const reason =
        i < firstKept
          ? this.move(unit, units[firstKept], true)
          : this.move(unit, units[i - 1], false);
      if (reason) return reason;
    }
    return null;
  }

  /** Take `num` from its parent's kids and put it to be read just before or after `sibling`. */
  private move(num: number, sibling: number, before: boolean): string | null {
    const from = this.parentOf(num);
    const fromKids = from === null ? null : this.kids(from);
    const at = fromKids?.refs.indexOf(num) ?? -1;
    if (from === null || !fromKids || at < 0) {
      return "a unit's parent cannot be read";
    }
    fromKids.texts.splice(at, 1);
    fromKids.refs.splice(at, 1);
    this.changed.add(from);

    const target = this.beside(sibling, before, from);
    const to = target?.parent ?? null;
    const toKids = to === null ? null : this.kids(to);
    const place = (target && toKids?.refs.indexOf(target.sibling)) ?? -1;
    if (to === null || !toKids || place < 0) {
      return "a unit's parent cannot be read";
    }
    const index = before ? place : place + 1;
    toKids.texts.splice(index, 0, indirectRef(this.pdf, num));
    toKids.refs.splice(index, 0, num);
    this.changed.add(to);
    const reparented = setDictEntry(
      this.body(num),
      "P",
      indirectRef(this.pdf, to),
    );
    const moved = reparented && this.nodes.keepingLanguage(num, reparented, to);
    if (!moved) return "a unit cannot be moved";
    this.bodies.set(num, moved);
    this.parents.set(num, to);
    this.nodes.forget([num]);
    return null;
  }

  /**
   * Where an element goes to be read just before or after `sibling`: beside
   * it, or beside a container `sibling` starts or ends, so a unit moved to
   * the edge of a section need not join it. `home`, the parent it left, is
   * taken where it is one of those, else the outermost. Never the tree root
   * itself, whose one kid is usually the whole document.
   */
  private beside(
    sibling: number,
    before: boolean,
    home: number,
  ): { parent: number; sibling: number } | null {
    let at = sibling;
    let parent = this.parentOf(at);
    if (parent === null) return null;
    const places = [{ parent, sibling: at }];
    while (parent !== this.treeRoot) {
      const kids = this.kids(parent)?.refs;
      const edge = kids && (before ? kids[0] : kids.at(-1));
      const up = this.parentOf(parent);
      if (edge !== at || up === null || up === this.treeRoot) break;
      at = parent;
      parent = up;
      places.push({ parent, sibling: at });
    }
    return places.find((place) => place.parent === home) ?? places.at(-1)!;
  }

  /** The elements from a kid of the tree root down to `num`; null when its /P chain does not reach the root. */
  private pathFromRoot(num: number): number[] | null {
    const path: number[] = [];
    for (let at: number | null = num; at !== this.treeRoot;) {
      if (at === null || path.includes(at)) return null;
      path.unshift(at);
      at = this.parentOf(at);
    }
    return path;
  }

  private compareTreeOrder(a: readonly number[], b: readonly number[]): number {
    let depth = 0;
    while (depth < a.length && depth < b.length && a[depth] === b[depth]) {
      depth++;
    }
    // One holding the other reads first: its own content comes before its kids'.
    if (depth === a.length || depth === b.length) return a.length - b.length;
    const parent = depth === 0 ? this.treeRoot : a[depth - 1];
    const kids = this.kids(parent)?.refs ?? [];
    return kids.indexOf(a[depth]) - kids.indexOf(b[depth]);
  }

  private parentOf(num: number): number | null {
    if (!this.parents.has(num)) {
      this.parents.set(num, this.pdf.dictRef(this.body(num), "P"));
    }
    return this.parents.get(num)!;
  }

  private kids(num: number): Kids | null {
    if (!this.kidsOf.has(num)) {
      const texts = elementKids(this.pdf, this.body(num));
      this.kidsOf.set(
        num,
        texts && { texts, refs: texts.map(referencedObject) },
      );
    }
    return this.kidsOf.get(num)!;
  }

  private body(num: number): string {
    return this.bodies.get(num) ?? this.pdf.objectBody(num) ?? "";
  }
}

/**
 * The indices of a longest strictly increasing subsequence of `values`:
 * the units already in tree order relative to one another, which stay put.
 */
export function longestInOrder(values: readonly number[]): Set<number> {
  // tails[k]: the index ending the best run of length k + 1 found so far.
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);
  for (const [i, value] of values.entries()) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (values[tails[mid]] < value) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[i] = tails[low - 1];
    tails[low] = i;
  }
  const kept = new Set<number>();
  for (let at = tails.at(-1) ?? -1; at >= 0; at = previous[at]) kept.add(at);
  return kept;
}
