import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";
import {
  displayBox,
  type DisplayBox,
} from "@editor/tools/pdfTextEditor/util/elementPlacement";

/** A line ending in a page number after leader dots. */
const LEADER_ENTRY = /\S\s*(?:\.{2,}|\u2026)\s*\d{1,4}$/;
/** A line ending in a number, an entry only when the numbers line up on the right. */
const NUMBER_ENTRY = /\S\s+\d{1,4}$/;
/** How far apart (points) right edges may be and still line up. */
const ALIGNED = 2;
/** The share of the page at its top and bottom that holds headers and footers. */
const FURNITURE_BAND = 0.08;
/** Tops this close (points) read as one line. */
const SAME_LINE = 2;

/** A run of the page's text and where it shows. */
export interface BodyLine {
  run: TextRunSnapshot;
  box: DisplayBox;
}

interface Line extends BodyLine {
  leader: boolean;
}

/**
 * The page's runs a reader reads as its body, top to bottom: not artifacts,
 * text in forms, or text in the header and footer bands, so a page number
 * in the footer is not read as part of what is above it.
 */
export function bodyLines(page: PageSnapshot): BodyLine[] {
  const display = { display: DisplayTransform.fromData(page.display) };
  const height = page.display.displayHeight;
  return page.runs
    .filter((run) => !run.artifact && !run.inForm && run.text.trim())
    .map((run) => ({ run, box: displayBox(display, run.bounds) }))
    .filter(
      ({ box }) =>
        box.bottom > height * FURNITURE_BAND &&
        box.top < height * (1 - FURNITURE_BAND),
    )
    .sort((a, b) => readingOrder(a.box, b.box));
}

/**
 * The page's text laid out as tables of contents: two or more of its body
 * lines (bodyLines) read one after another, each a single line ending in a
 * page number, every one after leader dots or with the numbers lined up on
 * the right. A run of several lines is never an entry, since each entry must
 * be a block of its own.
 */
export function detectContents(page: PageSnapshot): TextRunSnapshot[][] {
  const lines = bodyLines(page);
  const groups: TextRunSnapshot[][] = [];
  let current: Line[] = [];
  const close = () => {
    if (current.length >= 2 && laidOutAsContents(current)) {
      groups.push(current.map((line) => line.run));
    }
    current = [];
  };
  for (const { run, box } of lines) {
    const text = run.text.trim();
    const leader = LEADER_ENTRY.test(text);
    const entry = !text.includes("\n") && (leader || NUMBER_ENTRY.test(text));
    if (entry) current.push({ run, box, leader });
    else close();
  }
  close();
  return groups;
}

// Numbers lined up only because every line is as long, such as "Chapter 1"
// over "Chapter 2", are not a contents layout: the lines' widths must differ.
function laidOutAsContents(lines: readonly Line[]): boolean {
  if (lines.every((line) => line.leader)) return true;
  const spread = (values: number[]) =>
    Math.max(...values) - Math.min(...values);
  const rights = lines.map((line) => line.box.right);
  const widths = lines.map((line) => line.box.right - line.box.left);
  return spread(rights) <= ALIGNED && spread(widths) > ALIGNED;
}

function readingOrder(a: DisplayBox, b: DisplayBox): number {
  if (Math.abs(a.top - b.top) > SAME_LINE) return b.top - a.top;
  return a.left - b.left;
}
