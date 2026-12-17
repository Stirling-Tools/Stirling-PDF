// Chunks for retrieval: split by heading or page, capped at maxChars, each citing its block ids.
import { blockToMarkdown } from './markdown.js';
import type { StirlingDocument } from './types.js';

export interface ChunkOptions {
  by: 'heading' | 'page';
  maxChars?: number;
}

export interface Chunk {
  id: string;
  text: string;
  blockIds: string[];
  pages: number[];
  path: string[];
}

const FURNITURE = new Set(['page_header', 'page_footer', 'page_number']);

/** Splits an oversized text at whitespace so no piece exceeds max. */
function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function chunk(doc: StirlingDocument, opts: ChunkOptions = { by: 'heading' }): Chunk[] {
  const max = Math.max(200, opts.maxChars ?? 2000);
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  const push = () => {
    if (cur && cur.text.trim()) chunks.push(cur);
    cur = null;
  };
  const start = (path: string[]): Chunk => ({ id: `c${chunks.length + 1}`, text: '', blockIds: [], pages: [], path });

  for (const b of [...doc.blocks].sort((a, z) => a.order - z.order)) {
    if (FURNITURE.has(b.type)) continue;
    const md = blockToMarkdown(b);
    if (!md) continue;
    const isHeading = b.type === 'heading' || b.type === 'title';
    const breakHere = opts.by === 'page' ? cur !== null && (cur as Chunk).pages[0] !== b.page : isHeading;
    if (breakHere) push();
    const path = isHeading ? [...(b.path ?? []), b.text] : b.path ?? [];
    for (const piece of md.length > max ? splitText(md, max) : [md]) {
      if (cur && (cur as Chunk).text.length + piece.length + 2 > max) push();
      cur ??= start(path);
      cur.text += (cur.text ? '\n\n' : '') + piece;
      if (!cur.blockIds.includes(b.id)) cur.blockIds.push(b.id);
      if (!cur.pages.includes(b.page)) cur.pages.push(b.page);
    }
  }
  push();
  return chunks.map((c, i) => ({ ...c, id: `c${i + 1}` }));
}
