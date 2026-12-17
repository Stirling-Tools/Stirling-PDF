// Text patterns for lists, captions, footnotes, key/value lines and page numbers.

export const BULLET = /^[\u2022\u25CF\u25AA\u25A0\u25E6\u25CB\u2023\u2219\u00B7\u2013*-]\s+/;
export const NUMBERED = /^(?:\(?\d{1,3}[.)]|\(?[a-z][.)]|\(?(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)[.)])\s+\S/i;
export const CAPTION = /^(?:figure|fig\.|table|chart|exhibit|image|plate)\s*[0-9IVX]+[a-z]?\s*(?:[.:\u2013-]|\s|$)/i;
export const FOOTNOTE = /^(?:\d{1,2}|[*\u2020\u2021\u00A7\u00B6]|[\u00B9\u00B2\u00B3\u2070-\u2079]+)\s*\S/;
export const PAGE_NUMBER = /^(?:page\s*)?[-\u2013(\[]?\s*(?:\d{1,4}|[ivxlcdm]{1,6})\s*[-\u2013)\]]?(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const KEY_VALUE = /^([A-Za-z][\w .#/&()%'-]{0,39}?)\s*:\s+(\S.{0,119})$/;

export function isListStart(text: string): boolean {
  return BULLET.test(text) || NUMBERED.test(text);
}

export function keyValue(text: string): { key: string; value: string } | null {
  const m = KEY_VALUE.exec(text.trim());
  if (!m) return null;
  const key = m[1].trim();
  const value = m[2].trim();
  if (key.split(/\s+/).length > 5 || /^(https?|ftp|mailto)$/i.test(key)) return null;
  // A lowercase run of words after the colon is a sentence, not a value.
  const words = value.split(/\s+/).length;
  if (words > 12 || (words >= 4 && /^\p{Ll}/u.test(value))) return null;
  return { key, value };
}

/** Normalised text for matching repeated headers and outline titles. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();
}
