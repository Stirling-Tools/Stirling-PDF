// Cheap per-page triage used by the router: is the text layer usable, and what is on the page?
import { countRules } from './tables-ruled.js';
import type { PageLayout } from './layout.js';
import type { PageCheck } from './types.js';

const GRID = 64;

/** Share of the page covered by images, using a coarse grid so overlaps count once. */
export function imageCoverage(layout: PageLayout): number {
  const { width, height } = layout.scan;
  if (!layout.scan.ops.images.length) return 0;
  const cells = new Uint8Array(GRID * GRID);
  for (const r of layout.scan.ops.images) {
    const gx0 = Math.max(0, Math.floor((r.x0 / width) * GRID));
    const gx1 = Math.min(GRID, Math.ceil((r.x1 / width) * GRID));
    const gy0 = Math.max(0, Math.floor((r.y0 / height) * GRID));
    const gy1 = Math.min(GRID, Math.ceil((r.y1 / height) * GRID));
    for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) cells[y * GRID + x] = 1;
  }
  return Math.round((cells.reduce((s, c) => s + c, 0) / cells.length) * 1000) / 1000;
}

export function garbledRatio(layout: PageLayout): number {
  const { chars, badChars, ops } = layout.scan;
  const fromText = chars ? badChars / chars : 0;
  const fromGlyphs = ops.glyphs ? ops.unmappedGlyphs / ops.glyphs : 0;
  return Math.round(Math.max(fromText, fromGlyphs) * 1000) / 1000;
}

export function checkPage(layout: PageLayout, tagged: boolean): PageCheck {
  const { scan } = layout;
  const coverage = imageCoverage(layout);
  const widgets = scan.annotations.filter((a) => a.subtype === 'Widget').length;
  const underscores = scan.words.filter((w) => /_{4,}/.test(w.text)).length;
  const likelyTable = layout.tables.length > 0;
  const visibleRuns = scan.ops.runs.filter((r) => r.mode !== 3 && r.mode !== 7).length;
  return {
    page: scan.page,
    hasText: scan.chars > 0,
    charCount: scan.chars,
    imageCoverage: coverage,
    garbledRatio: garbledRatio(layout),
    ruledLines: countRules(scan.ops.edges),
    columns: layout.gutters.length + 1,
    likelyTable,
    likelyForm: widgets > 0 || underscores >= 2 || (scan.ops.formBoxes >= 3 && !likelyTable),
    likelyScan: coverage > 0.6 && (scan.chars < 50 || visibleRuns === 0),
    tagged,
  };
}
