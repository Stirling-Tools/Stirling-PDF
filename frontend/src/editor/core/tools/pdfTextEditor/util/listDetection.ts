import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  bodyLines,
  detectContents,
  type BodyLine,
} from "@editor/tools/pdfTextEditor/util/contentsDetection";
import {
  listLabel,
  type ListLabel,
} from "@editor/tools/pdfTextEditor/util/listLabels";

/** An item of a list laid out on the page. */
export interface LaidOutItem {
  run: TextRunSnapshot;
  /** The label its run's text starts with. */
  label: ListLabel;
  /** 0 in the list itself, one more in a list nested in the item before it at one less. */
  level: number;
}

/** Tops this close (points) read as one line. */
const SAME_LINE = 2;
/** How far apart (points) the left edges of one level's items may be. */
const SAME_INDENT = 4;
/** How far right of an item's left (points) the column read down from it reaches, at least. */
const COLUMN_REACH = 72;
/** How many of an item's lines high a gap below it may be and the list still go on. */
const MAX_GAP_LINES = 3;
const DEFAULT_FONT_SIZE = 12;

interface Line extends BodyLine {
  label: ListLabel | null;
}

/**
 * The page's text laid out as lists: two or more of its body lines
 * (bodyLines), each read straight after the one above it in its column and
 * starting with a label, indented further for each level of nesting. A list
 * of bullets and a numbered one meeting at the same indent are two lists.
 * Entries of a table of contents are no items, though they may be numbered.
 */
export function detectLists(page: PageSnapshot): LaidOutItem[][] {
  const contents = new Set(
    detectContents(page).flatMap((entries) => entries.map((run) => run.id)),
  );
  const lines: Line[] = bodyLines(page).map((line) => ({
    ...line,
    label: contents.has(line.run.id) ? null : listLabel(line.run.text),
  }));
  const next = new Map<Line, Line>();
  const followers = new Set<Line>();
  for (const line of lines) {
    const below = line.label ? lineBelow(line, lines) : null;
    if (below?.label && !followers.has(below)) {
      next.set(line, below);
      followers.add(below);
    }
  }
  return lines
    .filter((line) => line.label && !followers.has(line))
    .flatMap((head) => splitByKind(chain(head, next)))
    .filter((list) => list.length >= 2);
}

/**
 * The line read next down the column `line` is in, or null at its foot or
 * past a gap wide enough to end a list.
 */
function lineBelow(line: Line, lines: readonly Line[]): Line | null {
  const { left, right, top, bottom } = line.box;
  const reach = Math.max(right, left + COLUMN_REACH);
  let found: Line | null = null;
  for (const other of lines) {
    const { box } = other;
    if (box.top >= top - SAME_LINE) continue;
    if (box.right <= left || box.left >= reach) continue;
    if (!found || box.top > found.box.top) found = other;
  }
  // A run's bounds may hug its ink, so they say little of how tall its lines are.
  const lineHeight = line.run.fontSize || DEFAULT_FONT_SIZE;
  if (!found || bottom - found.box.top > lineHeight * MAX_GAP_LINES) {
    return null;
  }
  return found;
}

function chain(head: Line, next: ReadonlyMap<Line, Line>): Line[] {
  const items = [head];
  for (let line = next.get(head); line; line = next.get(line)) {
    items.push(line);
  }
  return items;
}

/**
 * `items` as lists, each item at its level: a new one wherever an item at
 * the first's indent is numbered when the first is not, or the other way.
 */
function splitByKind(items: readonly Line[]): LaidOutItem[][] {
  const lists: LaidOutItem[][] = [];
  let indents: number[] = [];
  let ordered = false;
  for (const line of items) {
    const label = line.label!;
    const level = indentLevel(indents, line.box.left);
    if (level === 0 && (lists.length === 0 || ordered !== isOrdered(label))) {
      lists.push([]);
      indents = [line.box.left];
      ordered = isOrdered(label);
    }
    lists.at(-1)!.push({ run: line.run, label, level: indents.length - 1 });
  }
  return lists;
}

/**
 * The level an item `left` from the page's edge is at, with `indents` the
 * left edges of the levels open above it, which it updates.
 */
function indentLevel(indents: number[], left: number): number {
  while (indents.length > 0 && left < indents.at(-1)! - SAME_INDENT) {
    indents.pop();
  }
  if (indents.length === 0 || left > indents.at(-1)! + SAME_INDENT) {
    indents.push(left);
  }
  return indents.length - 1;
}

function isOrdered(label: ListLabel): boolean {
  return label.kind === "ordered";
}
