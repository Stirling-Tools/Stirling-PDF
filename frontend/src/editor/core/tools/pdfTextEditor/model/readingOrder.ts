import type { FileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import type { StructureRole } from "@editor/tools/pdfTextEditor/model/structureTypes";

/**
 * What moves as one in a page's reading order: a block, or the table, list
 * or figure holding it (StructureNodes.readingUnit), as the session tags it.
 */
export interface ReadingUnit extends StructureRole {
  /** Unique in the document for the session, and kept while the unit is. */
  key: string;
  /** Its content on the page, in the page's layout order. */
  mcids: number[];
  /** The form field widgets it holds on the page, by index in the page's /Annots (AnnotationBox.index). */
  widgets: number[];
  /**
   * False when the save cannot move it: nothing above it could hold it
   * without taking other blocks with it, as for text a section owns itself.
   */
  movable: boolean;
}

/** The file's reading units, from its structure tree as read. */
export class FileReadingOrder {
  /** By block key, the unit it moves with; a block that cannot move is its own. */
  private readonly units = new Map<string, string>();
  private readonly fixed = new Set<string>();
  /** By block key, where the tree reads it: a unit's is its own block's. */
  private readonly positions = new Map<string, number>();
  private readonly roles = new Map<string, StructureRole>();

  constructor(structure: FileStructure) {
    for (const [index, block] of structure.blocks.entries()) {
      this.roles.set(block.key, { role: block.role, type: block.type });
      this.units.set(block.key, block.unit ?? block.key);
      if (block.unit === null) this.fixed.add(block.key);
      this.positions.set(block.key, index);
    }
  }

  /** The unit block `key` moves with; null for a block the tree does not reach. */
  unitOf(key: string): string | null {
    return this.units.get(key) ?? null;
  }

  /** Where the tree reads block `key` among the others; lower reads first. */
  position(key: string): number {
    return this.positions.get(key) ?? Infinity;
  }

  role(key: string): StructureRole | null {
    return this.roles.get(key) ?? null;
  }

  movable(key: string): boolean {
    return !this.fixed.has(key);
  }
}

/**
 * `units` read in the order `keys` gives them, as far as the save can write
 * it: a unit that cannot move keeps its place, and the others stay on the
 * side of it they were on, since the save moves them only among themselves.
 * A unit `keys` leaves out, such as one tagged since the order was set,
 * keeps its place after the unit it followed in `units`.
 */
export function inSessionOrder(
  units: readonly ReadingUnit[],
  keys: readonly string[],
): ReadingUnit[] {
  const byKey = new Map(units.map((unit) => [unit.key, unit]));
  const ordered = keys.flatMap((key) => {
    const unit = byKey.get(key);
    return unit ? [unit] : [];
  });
  const placed = new Set(ordered.map((unit) => unit.key));
  for (const [index, unit] of units.entries()) {
    if (placed.has(unit.key)) continue;
    const previous = units[index - 1];
    const at = previous
      ? ordered.findIndex((other) => other.key === previous.key) + 1
      : 0;
    ordered.splice(at, 0, unit);
    placed.add(unit.key);
  }
  const between = fixedSpans(units);
  return ordered.sort((a, b) => between.get(a.key)! - between.get(b.key)!);
}

/**
 * Whether moving unit `from` of `units` to `to`, as ReadingOrderControl.move
 * does, keeps it on the same side of every unit that cannot move.
 */
export function canMoveUnit(
  units: readonly ReadingUnit[],
  from: number,
  to: number,
): boolean {
  if (from === to || !units[from]?.movable || !units[to]) return false;
  const passed =
    from < to ? units.slice(from + 1, to + 1) : units.slice(to, from);
  return passed.every((unit) => unit.movable);
}

/**
 * By unit key, where it falls among the units of `units` that cannot move:
 * 2n after the nth of them, 2n - 1 for the nth itself.
 */
function fixedSpans(units: readonly ReadingUnit[]): Map<string, number> {
  const spans = new Map<string, number>();
  let fixed = 0;
  for (const unit of units) {
    if (!unit.movable) fixed++;
    spans.set(unit.key, unit.movable ? fixed * 2 : fixed * 2 - 1);
  }
  return spans;
}
