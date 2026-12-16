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
import type { StructureNodes } from "@editor/tools/pdfTextEditor/pdfdoc/structureNodes";

export interface UnitOrder {
  pageIndex: number;
  /**
   * Content each unit owns on the page, in the order to read the units.
   * Content of a unit already named is passed over. A unit that cannot move
   * keeps its place, and no other is moved past it.
   */
  mcids: readonly number[];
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
    const runs = orderedRuns(nodes, parentTree, order);
    const reason =
      typeof runs === "string"
        ? runs
        : runs.reduce<string | null>(
            (failure, units) => failure ?? tree.order(units),
            null,
          );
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
  nodes: StructureNodes,
  parentTree: ParentTreeWriter,
  { pageIndex, mcids }: UnitOrder,
): number[][] | string {
  const runs: number[][] = [[]];
  const named = new Set<number>();
  for (const mcid of mcids) {
    const owner = parentTree.owner(pageIndex, mcid);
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

/** Moves elements among their parents' kids, reading each body as the save leaves it. */
class TreeEditor {
  constructor(
    private readonly pdf: RawPdf,
    private readonly treeRoot: number,
    private readonly nodes: StructureNodes,
    private readonly bodies: Map<number, string>,
  ) {}

  /** Make `units` read in the order given; why not when it cannot. */
  order(units: readonly number[]): string | null {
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
    if (from === null) return "a unit's parent cannot be read";
    const fromKids = this.kids(from);
    const at = fromKids?.findIndex((kid) => referencedObject(kid) === num);
    if (!fromKids || at === undefined || at < 0) {
      return "a unit's parent cannot be read";
    }
    fromKids.splice(at, 1);
    const left = setDictEntry(this.body(from), "K", `[${fromKids.join(" ")}]`);
    if (!left) return "a unit's parent cannot be read";
    this.bodies.set(from, left);

    const target = this.beside(sibling, before, from);
    const to = target?.parent ?? null;
    const toKids = to === null ? null : this.kids(to);
    const place = toKids?.findIndex(
      (kid) => referencedObject(kid) === target?.sibling,
    );
    if (to === null || !toKids || place === undefined || place < 0) {
      return "a unit's parent cannot be read";
    }
    toKids.splice(before ? place : place + 1, 0, indirectRef(this.pdf, num));
    const joined = setDictEntry(this.body(to), "K", `[${toKids.join(" ")}]`);
    const reparented = setDictEntry(
      this.body(num),
      "P",
      indirectRef(this.pdf, to),
    );
    const moved = reparented && this.nodes.keepingLanguage(num, reparented, to);
    if (!joined || !moved) return "a unit cannot be moved";
    this.bodies.set(to, joined);
    this.bodies.set(num, moved);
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
      const kids = this.kids(parent)?.map(referencedObject);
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
    const kids = (this.kids(parent) ?? []).map(referencedObject);
    return kids.indexOf(a[depth]) - kids.indexOf(b[depth]);
  }

  private parentOf(num: number): number | null {
    return this.pdf.dictRef(this.body(num), "P");
  }

  private kids(num: number): string[] | null {
    return elementKids(this.pdf, this.body(num));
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
