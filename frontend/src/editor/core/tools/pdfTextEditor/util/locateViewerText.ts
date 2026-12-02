import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type {
  PageSnapshot,
  TextRange,
} from "@editor/tools/pdfTextEditor/types";

/** A box on the page in PDF points, measured from the top-left corner. */
export interface ViewerRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The run holding the start of text selected in the viewer, and the span of
 * it that run holds. The viewer and the editor split a page's text into
 * different pieces, so the match is the longest start of the selection that
 * one run contains; a paragraph run holds a selection across its lines.
 * Whitespace compares loosely, as the viewer and the run break lines with
 * different characters. Where that text appears more than once, in one run
 * or several, the copy nearest the viewer's selection wins.
 */
export function locateViewerText(
  page: PageSnapshot,
  text: string,
  near?: ViewerRect,
): { runId: string; range: TextRange } | null {
  const wanted = collapseSpaces(text).text.trim();
  if (!wanted) return null;

  const candidates = page.runs.map((run) => {
    const flat = collapseSpaces(run.text);
    return { run, flat, length: longestPrefixIn(wanted, flat.text) };
  });
  const length = Math.max(0, ...candidates.map((c) => c.length));
  if (length === 0) return null;
  const part = wanted.slice(0, length).trimEnd();

  const point = near ? pointInPdf(page, near) : null;
  let best: { runId: string; range: TextRange; distance: number } | null = null;
  for (const { run, flat } of candidates) {
    for (let i = flat.text.indexOf(part); i !== -1;) {
      const range = {
        start: flat.offsets[i],
        end: flat.offsets[i + part.length - 1] + 1,
      };
      const distance = point ? distanceTo(copyCentre(run, range), point) : 0;
      if (!best || distance < best.distance) {
        best = { runId: run.id, range, distance };
      }
      i = flat.text.indexOf(part, i + 1);
    }
  }
  return best && { runId: best.runId, range: best.range };
}

type Run = PageSnapshot["runs"][number];
type Point = { x: number; y: number };

/** Text with each stretch of whitespace as one space; `offsets[i]` is where its character `i` sits in the original. */
interface Collapsed {
  text: string;
  offsets: number[];
}

function collapseSpaces(text: string): Collapsed {
  let out = "";
  const offsets: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const space = /\s/.test(text[i]);
    if (space && out.endsWith(" ")) continue;
    out += space ? " " : text[i];
    offsets.push(i);
  }
  return { text: out, offsets };
}

function longestPrefixIn(line: string, text: string): number {
  let lo = 0;
  let hi = Math.min(line.length, text.length);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (text.includes(line.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The centre of the viewer's selection in PDF space. Only an unrotated page
 * shares the viewer's axes; on any other there is no point, which leaves the
 * first match.
 */
function pointInPdf(page: PageSnapshot, near: ViewerRect): Point | null {
  if (page.display.rotate !== 0) return null;
  return DisplayTransform.fromData(page.display).invert(
    near.x + near.width / 2,
    page.display.displayHeight - (near.y + near.height / 2),
  );
}

/**
 * Placement across lines is known far better than placement along one, which
 * assumes even character widths, so a line off counts this many times more.
 */
const LINE_WEIGHT = 4;

function distanceTo(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, (a.y - b.y) * LINE_WEIGHT);
}

function copyCentre(run: Run, range: TextRange): Point {
  const a = placeOffset(run, range.start);
  const b = placeOffset(run, range.end);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Estimated page position of `offset` in the run. A run keeps no
 * per-character positions, so its lines are taken as evenly spaced and its
 * characters as even in width; a run without line breaks is taken as filling
 * its `paragraphLineCount` lines evenly.
 */
function placeOffset(run: Run, offset: number): Point {
  const { text, bounds: b } = run;
  const lines = text.split("\n");
  let lineCount: number;
  let lineChars: number;
  let line: number;
  let column: number;
  if (lines.length > 1) {
    lineCount = lines.length;
    lineChars = Math.max(...lines.map((l) => l.length));
    const before = text.slice(0, offset);
    line = before.split("\n").length - 1;
    column = offset - (before.lastIndexOf("\n") + 1);
  } else {
    lineCount = Math.max(1, run.paragraphLineCount ?? 1);
    lineChars = text.length / lineCount;
    line = Math.min(lineCount - 1, Math.floor(offset / lineChars));
    column = offset - line * lineChars;
  }
  return {
    x: b.x + (column / Math.max(1, lineChars)) * b.width,
    y: b.y + b.height - ((line + 0.5) / lineCount) * b.height,
  };
}
