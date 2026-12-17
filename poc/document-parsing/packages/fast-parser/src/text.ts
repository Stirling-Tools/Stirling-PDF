// Words from pdf.js getTextContent, placed in view space with size and weight.
import { apply, multiply, rectFromPoints, type Matrix, type Rect } from './geometry.js';

export interface Word {
  text: string;
  rect: Rect;
  baseline: number;
  size: number;
  bold: boolean;
  italic: boolean;
  /** True when this word followed whitespace inside the same text item. */
  spaced: boolean;
  upright: boolean;
}

export interface TextExtract {
  words: Word[];
  chars: number;
  badChars: number;
}

interface RawItem {
  str?: string;
  transform?: number[];
  width?: number;
  fontName?: string;
}

interface FontStyle {
  ascent?: number;
  descent?: number;
}

export interface FontInfo {
  bold: boolean;
  italic: boolean;
}

const BAD_CHAR = /[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000E-\u001F]/g;

export function fontInfo(commonObjs: { has(id: string): boolean; get(id: string): unknown }, fontName: string): FontInfo {
  let name = '';
  let flags: { bold?: boolean; black?: boolean; italic?: boolean } = {};
  try {
    if (commonObjs.has(fontName)) {
      const font = commonObjs.get(fontName) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean };
      name = font?.name ?? '';
      flags = font ?? {};
    }
  } catch {
    // Font not loaded yet; fall back to plain weight.
  }
  const bold = Boolean(flags.bold || flags.black) || /bold|black|heavy|semibold|demi/i.test(name);
  const italic = Boolean(flags.italic) || /italic|oblique/i.test(name);
  return { bold, italic };
}

export function extractWords(
  items: unknown[],
  styles: Record<string, FontStyle>,
  view: Matrix,
  fonts: (fontName: string) => FontInfo,
): TextExtract {
  const words: Word[] = [];
  let chars = 0;
  let badChars = 0;
  for (const raw of items) {
    const item = raw as RawItem;
    const str = item.str ?? '';
    if (!item.transform || str.trim() === '') continue;
    const nonSpace = str.replace(/\s+/g, '');
    chars += nonSpace.length;
    badChars += (nonSpace.match(BAD_CHAR) ?? []).length;

    const t = item.transform;
    const m = multiply(view, t);
    const scale = Math.hypot(t[0], t[1]) || 1;
    const textWidth = (item.width ?? 0) / scale;
    const style = styles[item.fontName ?? ''] ?? {};
    const ascent = style.ascent && style.ascent > 0.2 ? style.ascent : 0.8;
    const descent = style.descent && style.descent < 0 ? style.descent : -0.2;
    const size = Math.hypot(m[2], m[3]);
    const upright = m[0] > 0 && Math.abs(m[1]) < 0.05 * Math.abs(m[0]) && m[3] < 0 && Math.abs(m[2]) < 0.05 * Math.abs(m[3]);
    const font = fonts(item.fontName ?? '');
    const boxOf = (a: number, b: number) =>
      rectFromPoints([apply(m, a, descent), apply(m, b, descent), apply(m, a, ascent), apply(m, b, ascent)]);

    if (!upright) {
      words.push({ text: str.trim(), rect: boxOf(0, textWidth), baseline: apply(m, 0, 0)[1], size, ...font, spaced: false, upright });
      continue;
    }
    // Split the run into words, placing each by its share of characters.
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(str))) {
      const a = (match.index / str.length) * textWidth;
      const b = ((match.index + match[0].length) / str.length) * textWidth;
      words.push({ text: match[0], rect: boxOf(a, b), baseline: m[5], size, ...font, spaced: match.index > 0, upright });
    }
  }
  return { words, chars, badChars };
}
