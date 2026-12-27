/**
 * The order content reads in from where it sits on the page, for content
 * whose tags do not say: columns are found by the gutters between them and
 * read in the script's direction, and full-width content such as a title or
 * a figure across both columns divides the page into bands read top to
 * bottom (a recursive XY-cut). A rule drawn across the page divides it too,
 * though it is not read. Columns that are a table's are read row by row
 * instead (isTable).
 *
 * Vertical text, as in traditional Chinese or Japanese layout, is not read
 * as such: its columns would be taken for lines.
 */
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { isMostlyRtl } from "@editor/tools/pdfTextEditor/util/bidi";
import {
  displayBox,
  type DisplayBox,
} from "@editor/tools/pdfTextEditor/util/elementPlacement";

export type ReadingDirection = "ltr" | "rtl";

/** Narrower gaps (points) are spaces between words or cells, not between columns. */
const MIN_GUTTER = 6;

/** Tops this close (points) read as one line. */
const SAME_LINE = 2;

/** A shape at most this thick and at least this long (points) is a rule, dividing content. */
const RULE_THICKNESS = 3;
const RULE_LENGTH = 36;

/** The item a rule's piece stands for: none. */
const RULE = -1;

/** Content to order, by key, and the boxes it is drawn in as the page displays them. */
export interface LayoutItem<K> {
  key: K;
  boxes: readonly DisplayBox[];
}

interface Piece {
  item: number;
  box: DisplayBox;
}

/** The direction most of a page's text is written in, which its columns are read in. */
export function textDirection(texts: readonly string[]): ReadingDirection {
  return isMostlyRtl(texts.join("\n")) ? "rtl" : "ltr";
}

/** The rules the page draws itself (see RULE_THICKNESS), as it displays them. */
export function pageRules(
  page: Pick<Page, "shapes" | "display">,
): DisplayBox[] {
  return page.shapes.flatMap((shape) => {
    if (shape.containerPtr !== 0) return [];
    const box = displayBox(page, shape.bounds);
    const thickness = Math.min(box.right - box.left, box.top - box.bottom);
    const length = Math.max(box.right - box.left, box.top - box.bottom);
    return thickness <= RULE_THICKNESS && length >= RULE_LENGTH ? [box] : [];
  });
}

/**
 * The keys of `items` in reading order, each placed where its first box
 * reads, with `rules` dividing them.
 */
export function layoutOrder<K>(
  items: readonly LayoutItem<K>[],
  direction: ReadingDirection,
  rules: readonly DisplayBox[] = [],
): K[] {
  const pieces = [
    ...items.flatMap((item, index) =>
      item.boxes.map((box) => ({ item: index, box })),
    ),
    ...rules.map((box) => ({ item: RULE, box })),
  ];
  const seen = new Set<number>([RULE]);
  const keys: K[] = [];
  for (const piece of orderPieces(pieces, direction)) {
    if (seen.has(piece.item)) continue;
    seen.add(piece.item);
    keys.push(items[piece.item].key);
  }
  return keys;
}

function orderPieces(
  pieces: readonly Piece[],
  direction: ReadingDirection,
): Piece[] {
  if (pieces.length <= 1) return [...pieces];
  const columns = columnsOf(pieces);
  if (columns.length > 1) {
    if (isTable(columns)) return byRows(pieces, direction);
    if (direction === "rtl") columns.reverse();
    return columns.flatMap((column) => orderPieces(column, direction));
  }
  const bands = splitBands(pieces);
  if (bands.length > 1) {
    return bands.flatMap((band) => orderPieces(band, direction));
  }
  return [...pieces].sort((a, b) => lineOrder(a.box, b.box, direction));
}

/**
 * The pieces in columns, left to right, split at each vertical gutter
 * running the whole height; all in one when that leaves a column beside no
 * other, as content at either side of the page at different heights is.
 */
function columnsOf(pieces: readonly Piece[]): Piece[][] {
  const columns = splitAtGutters(pieces);
  const spans = columns.map((column) => ({
    top: Math.max(...column.map((piece) => piece.box.top)),
    bottom: Math.min(...column.map((piece) => piece.box.bottom)),
  }));
  const besideAnother = spans.every((span, i) =>
    spans.some(
      (other, j) =>
        j !== i && other.bottom < span.top && span.bottom < other.top,
    ),
  );
  return besideAnother ? columns : [[...pieces]];
}

/**
 * Whether `columns` are a table's: its items start on rows the columns
 * share, at least two and most of those any starts on, and some gutter is
 * wider than the column beside it. A page's columns line up on a row or two
 * at most, by chance, and are wider than their gutters, even where each of
 * their lines is tagged on its own.
 */
function isTable(columns: readonly Piece[][]): boolean {
  const content = columns.map((column) =>
    column.filter((piece) => piece.item !== RULE),
  );
  if (content.some((column) => column.length === 0)) return false;
  const starts = content.flatMap((column, index) =>
    [...firstBoxes(column)].map((box) => ({ box, column: index })),
  );
  const rows = rowsOf(starts, ({ box }) => box).map(
    (row) => new Set(row.map(({ column }) => column)),
  );
  const shared = rows.filter((row) => row.size > 1).length;
  if (shared < 2 || shared * 2 <= rows.length) return false;
  const spans = content.map((column) => ({
    left: Math.min(...column.map((piece) => piece.box.left)),
    right: Math.max(...column.map((piece) => piece.box.right)),
  }));
  return spans.some((span, i) => {
    const next = spans[i + 1];
    if (!next) return false;
    const gap = next.left - span.right;
    return gap > Math.min(span.right - span.left, next.right - next.left);
  });
}

/** The highest box of each item among `pieces`: where it starts there. */
function firstBoxes(pieces: readonly Piece[]): Iterable<DisplayBox> {
  const first = new Map<number, DisplayBox>();
  for (const { item, box } of pieces) {
    const known = first.get(item);
    if (!known || box.top > known.top) first.set(item, box);
  }
  return first.values();
}

/** `pieces` row by row, top to bottom, each row in the script's direction. */
function byRows(
  pieces: readonly Piece[],
  direction: ReadingDirection,
): Piece[] {
  return rowsOf(pieces, (piece) => piece.box).flatMap((row) =>
    row.sort((a, b) =>
      direction === "rtl" ? b.box.right - a.box.right : a.box.left - b.box.left,
    ),
  );
}

/** `things` in rows, top to bottom: each row what sits level with its highest. */
function rowsOf<T>(
  things: readonly T[],
  boxOf: (thing: T) => DisplayBox,
): T[][] {
  const rows: { first: DisplayBox; things: T[] }[] = [];
  for (const thing of [...things].sort((a, b) => boxOf(b).top - boxOf(a).top)) {
    const row = rows.at(-1);
    if (row && level(row.first, boxOf(thing))) row.things.push(thing);
    else rows.push({ first: boxOf(thing), things: [thing] });
  }
  return rows.map((row) => row.things);
}

// Level when they overlap by half the shorter's height: cells of one row set
// in different sizes still are.
function level(a: DisplayBox, b: DisplayBox): boolean {
  const overlap = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
  return overlap * 2 >= Math.min(a.top - a.bottom, b.top - b.bottom);
}

function splitAtGutters(pieces: readonly Piece[]): Piece[][] {
  const sorted = [...pieces].sort((a, b) => a.box.left - b.box.left);
  const columns: Piece[][] = [];
  let right = -Infinity;
  for (const piece of sorted) {
    if (piece.box.left - right >= MIN_GUTTER) columns.push([]);
    columns.at(-1)!.push(piece);
    right = Math.max(right, piece.box.right);
  }
  return columns;
}

/**
 * The pieces in bands, top to bottom, split where nothing overlaps
 * vertically. Bands that together keep a gutter one of them has are one
 * band, read column by column: the rows of a two-column layout, which a
 * horizontal gap may happen to cross.
 */
function splitBands(pieces: readonly Piece[]): Piece[][] {
  const sorted = [...pieces].sort((a, b) => b.box.top - a.box.top);
  const rows: Piece[][] = [];
  let bottom = Infinity;
  for (const piece of sorted) {
    if (piece.box.top <= bottom) {
      rows.push([]);
      bottom = piece.box.bottom;
    } else {
      bottom = Math.min(bottom, piece.box.bottom);
    }
    rows.at(-1)!.push(piece);
  }
  const bands: Piece[][] = [];
  for (const row of rows) {
    const band = bands.at(-1);
    if (band && sharesColumns(band, row)) band.push(...row);
    else bands.push([...row]);
  }
  return bands;
}

// A gutter only the two together have (one line ending at the left, the
// next starting at the right) is no column break.
function sharesColumns(band: readonly Piece[], row: readonly Piece[]): boolean {
  if (columnsOf([...band, ...row]).length < 2) return false;
  return columnsOf(band).length > 1 || columnsOf(row).length > 1;
}

function lineOrder(
  a: DisplayBox,
  b: DisplayBox,
  direction: ReadingDirection,
): number {
  if (Math.abs(a.top - b.top) > SAME_LINE) return b.top - a.top;
  return direction === "rtl" ? b.right - a.right : a.left - b.left;
}
