// Word grouping helpers: rows by baseline and text joining with hyphen repair.
import { unionAll } from './geometry.js';
import type { Line } from './model.js';
import type { Word } from './text.js';

/** Clusters words into rows sharing a baseline, each sorted left to right. */
export function groupRows(words: Word[]): Word[][] {
  const sorted = [...words].sort((a, b) => a.baseline - b.baseline || a.rect.x0 - b.rect.x0);
  const rows: Word[][] = [];
  let current: Word[] = [];
  let ref = 0;
  for (const w of sorted) {
    if (current.length && Math.abs(w.baseline - ref) <= 0.4 * Math.max(w.size, current[0].size)) {
      current.push(w);
    } else {
      if (current.length) rows.push(current);
      current = [w];
      ref = w.baseline;
    }
  }
  if (current.length) rows.push(current);
  return rows.map((r) => r.sort((a, b) => a.rect.x0 - b.rect.x0));
}

export function joinWords(words: Word[]): string {
  let out = '';
  words.forEach((w, i) => {
    if (i === 0) {
      out = w.text;
      return;
    }
    const prev = words[i - 1];
    const gap = w.rect.x0 - prev.rect.x1;
    out += w.spaced || gap > 0.15 * Math.min(w.size, prev.size) ? ' ' + w.text : w.text;
  });
  return out;
}

/** Joins wrapped lines; "exam-" + "ple" becomes "example". */
export function joinLines(texts: string[]): string {
  let out = '';
  for (const t of texts) {
    const text = t.trim();
    if (!out) {
      out = text;
    } else if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(text)) {
      out = out.slice(0, -1) + text;
    } else {
      out += ' ' + text;
    }
  }
  return out;
}

export function makeLine(words: Word[], colWidth: number): Line {
  const sorted = [...words].sort((a, b) => a.rect.x0 - b.rect.x0);
  const sizes = sorted.map((w) => w.size).sort((a, b) => a - b);
  const letters = sorted.filter((w) => /[A-Za-z0-9]/.test(w.text));
  return {
    words: sorted,
    rect: unionAll(sorted.map((w) => w.rect)),
    text: joinWords(sorted),
    size: sizes[sizes.length >> 1],
    bold: letters.length > 0 && letters.every((w) => w.bold),
    baseline: sorted[0].baseline,
    upright: sorted.every((w) => w.upright),
    colWidth,
  };
}
