// Page furniture: text in the top or bottom 8% that repeats across pages, plus page numbers.
import type { Line } from './model.js';
import { PAGE_NUMBER, normalize } from './patterns.js';

export type BandType = 'page_header' | 'page_footer' | 'page_number';

export interface BandPage {
  height: number;
  lines: Line[];
}

const BAND = 0.08;

export function classifyBands(pages: BandPage[]): Map<Line, BandType> {
  const out = new Map<Line, BandType>();
  const seen = new Map<string, Set<number>>();
  const inTop = (l: Line, h: number) => l.rect.y0 < BAND * h;
  const inBottom = (l: Line, h: number) => l.rect.y1 > (1 - BAND) * h;

  pages.forEach((p, i) => {
    for (const l of p.lines) {
      if (!inTop(l, p.height) && !inBottom(l, p.height)) continue;
      const key = (inTop(l, p.height) ? 'T:' : 'B:') + normalize(l.text);
      seen.set(key, (seen.get(key) ?? new Set()).add(i));
    }
  });
  const need = pages.length <= 2 ? 2 : Math.max(2, Math.ceil(pages.length * 0.4));

  pages.forEach((p) => {
    for (const l of p.lines) {
      const top = inTop(l, p.height);
      if (!top && !inBottom(l, p.height)) continue;
      if (PAGE_NUMBER.test(l.text.trim())) {
        out.set(l, 'page_number');
        continue;
      }
      const key = (top ? 'T:' : 'B:') + normalize(l.text);
      if ((seen.get(key)?.size ?? 0) >= need) out.set(l, top ? 'page_header' : 'page_footer');
    }
  });
  return out;
}

