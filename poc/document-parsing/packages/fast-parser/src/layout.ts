// Per-page layout: tables claim their words first, then gutters, lines and figures.
import { area, center, contains, intersect, median, type Rect } from './geometry.js';
import type { Gutter, Line, TableGeom } from './model.js';
import { buildLines, findGutters } from './columns.js';
import type { PageScan } from './page.js';
import { findRuledTables } from './tables-ruled.js';
import { findTextTables } from './tables-text.js';
import type { Word } from './text.js';

export interface PageLayout {
  scan: PageScan;
  words: Word[];
  lines: Line[];
  tables: TableGeom[];
  figures: Rect[];
  gutters: Gutter[];
}

const BAND = 0.08;
const FIGURE_MIN_SHARE = 0.05;

function claim(words: Word[], tables: TableGeom[]): Word[] {
  return words.filter((w) => !tables.some((t) => contains(t.rect, ...center(w.rect), 1)));
}

function figuresOf(images: Rect[], pageArea: number): Rect[] {
  const big = images.filter((r) => area(r) >= FIGURE_MIN_SHARE * pageArea).sort((a, b) => area(b) - area(a));
  const out: Rect[] = [];
  for (const r of big) {
    const dup = out.some((o) => area(intersect(o, r) ?? { x0: 0, y0: 0, x1: 0, y1: 0 }) > 0.8 * area(r));
    if (!dup) out.push(r);
  }
  return out;
}

export function layoutPage(scan: PageScan): PageLayout {
  const { bounds, height } = scan;
  const words = scan.words.filter((w) => intersect(w.rect, bounds) !== null);
  const ruled = findRuledTables(scan.ops.edges, scan.ops.filled, words);
  const afterRuled = claim(words, ruled);
  const borderless = findTextTables(afterRuled);
  const flow = claim(afterRuled, borderless);
  const bodyWords = flow.filter((w) => w.rect.y0 >= BAND * height && w.rect.y1 <= (1 - BAND) * height);
  const size = median(bodyWords.map((w) => w.size)) || 10;
  const gutters = findGutters(bodyWords, size, height);
  return {
    scan,
    words,
    lines: buildLines(flow, gutters),
    tables: [...ruled, ...borderless],
    figures: figuresOf(scan.ops.images, (bounds.x1 - bounds.x0) * (bounds.y1 - bounds.y0)),
    gutters,
  };
}
