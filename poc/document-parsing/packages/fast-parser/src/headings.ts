// Headings from a font-size histogram (body = most common size), bold lines and the outline.
import type { Line } from './model.js';
import type { Para } from './paragraphs.js';
import { CAPTION, keyValue, normalize } from './patterns.js';
import type { OutlineEntry } from './types.js';

const round = (v: number) => Math.round(v * 2) / 2;

/** Most common font size, weighted by characters. */
export function bodySize(lines: Line[]): number {
  const hist = new Map<number, number>();
  for (const l of lines) hist.set(round(l.size), (hist.get(round(l.size)) ?? 0) + l.text.length);
  let best = 10;
  let count = -1;
  for (const [size, n] of hist) if (n > count) [best, count] = [size, n];
  return best;
}

function looksLikeHeading(p: Para): boolean {
  const t = p.text.trim();
  return p.lines.length <= 3 && t.length >= 2 && t.length <= 150 && /\p{L}/u.test(t) && !/[,;]$/.test(t) && !CAPTION.test(t);
}

/** Assigns title, heading levels and confidence in place. */
export function classifyHeadings(paras: Para[], body: number, pageHeights: number[], outline: OutlineEntry[]): void {
  const flow = paras.filter((p) => p.type === 'paragraph' || p.type === 'list_item');
  const bySize = flow.filter((p) => looksLikeHeading(p) && p.size >= body * 1.15 + 0.3);
  const byBold = flow.filter(
    (p) => !bySize.includes(p) && looksLikeHeading(p) && p.bold && p.lines.length <= 2 && p.size >= body * 0.95 && p.text.length <= 100 && !/\.$/.test(p.text) && !keyValue(p.text),
  );

  const firstPage = bySize.filter((p) => p.page === 1 && p.rect.y0 < 0.4 * pageHeights[0]);
  const maxSize = Math.max(0, ...bySize.map((p) => p.size));
  const title = firstPage.sort((a, b) => b.size - a.size || a.rect.y0 - b.rect.y0)[0];
  if (title && (title.size >= 1.3 * body || title.size >= maxSize)) {
    title.type = 'title';
    title.level = undefined;
    title.confidence = 0.85;
  }

  const sizes: number[] = [];
  for (const s of bySize.filter((p) => p.type !== 'title').map((p) => round(p.size)).sort((a, b) => b - a)) {
    if (!sizes.length || sizes[sizes.length - 1] - s > 0.6) sizes.push(s);
  }
  for (const p of bySize) {
    if (p.type === 'title') continue;
    p.type = 'heading';
    p.level = Math.min(3, sizes.findIndex((s) => Math.abs(s - round(p.size)) <= 0.6) + 1 || 3);
    p.confidence = 0.85;
  }
  for (const p of byBold) {
    p.type = 'heading';
    p.level = Math.min(3, sizes.length + 1);
    p.confidence = 0.65;
  }
  applyOutline(flow, outline);
}

/** Bookmarks confirm or promote headings and give the true level. */
function applyOutline(paras: Para[], outline: OutlineEntry[]): void {
  if (!outline.length) return;
  const levels = new Map<string, OutlineEntry>();
  for (const e of outline) if (!levels.has(normalize(e.title))) levels.set(normalize(e.title), e);
  for (const p of paras) {
    if (p.type === 'title' || p.lines.length > 2) continue;
    const entry = levels.get(normalize(p.text));
    if (!entry || (entry.page !== null && entry.page !== p.page)) continue;
    p.type = 'heading';
    p.level = Math.min(6, Math.max(1, entry.level));
    p.confidence = 0.95;
  }
}

/** Heading breadcrumbs for every block, in reading order. */
export function assignPaths(paras: Para[]): Map<Para, string[]> {
  const out = new Map<Para, string[]>();
  const stack: Array<{ level: number; text: string }> = [];
  for (const p of paras) {
    if (p.type === 'title' || p.type === 'heading') {
      const level = p.type === 'title' ? 0 : p.level ?? 3;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      out.set(p, stack.map((s) => s.text));
      stack.push({ level, text: p.text });
    } else {
      out.set(p, stack.map((s) => s.text));
    }
  }
  return out;
}
