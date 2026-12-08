import type { TextRunSnapshot } from "@editor/tools/pdfTextEditor/types";

/** A line of text ending in a page number, after leader dots or a space. */
const ENTRY = /\S(?:\s*(?:\.{2,}|…)\s*|\s+)\d{1,4}$/;

/**
 * The page's text laid out as tables of contents: two or more runs read one
 * after another, each a single line ending in a page number. A run of
 * several lines is never an entry, since each entry must be a block of its
 * own. Artifacts and text in forms are skipped, so a page number in the
 * footer is not read as the last entry.
 */
export function detectContents(
  runs: readonly TextRunSnapshot[],
): TextRunSnapshot[][] {
  const groups: TextRunSnapshot[][] = [];
  let current: TextRunSnapshot[] = [];
  const close = () => {
    if (current.length >= 2) groups.push(current);
    current = [];
  };
  const read = runs
    .filter((run) => !run.artifact && !run.inForm && run.text.trim())
    .sort(readingOrder);
  for (const run of read) {
    const text = run.text.trim();
    if (!text.includes("\n") && ENTRY.test(text)) current.push(run);
    else close();
  }
  close();
  return groups;
}

// PDF space puts y=0 at the bottom, so the higher top edge reads first.
function readingOrder(a: TextRunSnapshot, b: TextRunSnapshot): number {
  const topA = a.bounds.y + a.bounds.height;
  const topB = b.bounds.y + b.bounds.height;
  if (Math.abs(topA - topB) > 1) return topB - topA;
  return a.bounds.x - b.bounds.x;
}
