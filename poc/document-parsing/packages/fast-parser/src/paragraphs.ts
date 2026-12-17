// Groups ordered lines into paragraphs and list items using spacing, indent and font cues.
import { unionAll, type Rect } from './geometry.js';
import type { Line, TableGeom } from './model.js';
import { CAPTION, isListStart, keyValue } from './patterns.js';
import { joinLines } from './words.js';
import type { BlockType } from './types.js';

export interface Para {
  page: number;
  type: BlockType;
  lines: Line[];
  rect: Rect;
  text: string;
  size: number;
  bold: boolean;
  level?: number;
  confidence: number;
  table?: TableGeom;
  fields?: Array<{ name: string; value: string }>;
  extraText?: string;
}

export type FlowItem = { rect: Rect; line?: Line; para?: Para };

function startsNew(prev: Line, cur: Line, first: Line, para: Line[]): boolean {
  const size = Math.max(prev.size, cur.size);
  if (!prev.upright || !cur.upright) return true;
  if (Math.abs(prev.size - cur.size) > 0.12 * size) return true;
  if (prev.bold !== cur.bold) return true;
  if (cur.baseline - prev.baseline > 1.7 * size || cur.baseline <= prev.baseline) return true;
  if (cur.rect.y0 - prev.rect.y1 > 0.9 * size) return true;
  if (cur.rect.x0 > prev.rect.x1 || cur.rect.x1 < prev.rect.x0) return true;
  if (isListStart(cur.text) || CAPTION.test(cur.text)) return true;
  if (keyValue(prev.text) && keyValue(cur.text)) return true;
  const listPara = isListStart(first.text);
  // A hanging list item continues on indented lines; prose breaks on a first-line indent.
  if (listPara) return cur.rect.x0 < first.rect.x0 + 0.5 * size;
  if (cur.rect.x0 > prev.rect.x0 + 0.8 * size && para.length >= 1 && prev !== first) return true;
  if (cur.rect.x0 > prev.rect.x0 + 0.8 * size && para.length === 1 && prev.rect.x1 - prev.rect.x0 > 0.85 * prev.colWidth) return true;
  // A line ending mid-sentence followed by a lowercase start is a wrap, whatever the widths.
  if (/[\p{Ll},;(-]$/u.test(prev.text) && /^\p{Ll}/u.test(cur.text)) return false;
  const short = (l: Line) => l.rect.x1 - l.rect.x0 < 0.55 * l.colWidth;
  if (short(prev) && short(cur)) return true;
  if (short(prev) && /[.!?:]$/.test(prev.text)) return true;
  return false;
}

export function makePara(page: number, lines: Line[]): Para {
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  return {
    page,
    type: isListStart(lines[0].text) ? 'list_item' : 'paragraph',
    lines,
    rect: unionAll(lines.map((l) => l.rect)),
    text: joinLines(lines.map((l) => l.text)),
    size: sizes[sizes.length >> 1],
    bold: lines.every((l) => l.bold),
    confidence: 0.9,
  };
}

/** Walks items in reading order, merging consecutive compatible lines. */
export function groupParagraphs(page: number, items: FlowItem[]): Para[] {
  const out: Para[] = [];
  let current: Line[] = [];
  const flush = () => {
    if (current.length) out.push(makePara(page, current));
    current = [];
  };
  for (const item of items) {
    if (item.para) {
      flush();
      out.push(item.para);
      continue;
    }
    const line = item.line!;
    if (current.length && startsNew(current[current.length - 1], line, current[0], current)) flush();
    current.push(line);
  }
  flush();
  return out;
}
