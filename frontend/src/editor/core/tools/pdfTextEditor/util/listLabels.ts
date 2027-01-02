import type { ListNumbering } from "@editor/tools/pdfTextEditor/model/PageStructure";

/** The label a list item's text starts with, such as "•", "3." or "(iv)". */
export interface ListLabel {
  /** Where it starts and ends in the text, in code units. */
  start: number;
  end: number;
  /**
   * A bullet only ever starts an item; a dash or an ordinal can also start a
   * wrapped line of prose ("in section\n2. The ...").
   */
  kind: "bullet" | "dash" | "ordered";
  /** How it numbers its item; null for a dash, which none describes. */
  numbering: ListNumbering | null;
}

const BULLETS: Readonly<Record<string, ListNumbering>> = {
  "•": "Disc",
  "●": "Disc",
  "∙": "Disc",
  "·": "Disc",
  "‣": "Disc",
  "⁃": "Disc",
  "►": "Disc",
  "▸": "Disc",
  "➢": "Disc",
  "": "Disc", // Symbol font's bullet, unmapped
  "○": "Circle",
  "◦": "Circle",
  "▪": "Square",
  "■": "Square",
  "□": "Square",
  "": "Square", // Wingdings' square bullet, unmapped
};

const DASHES = /^[-–—]$/;
// Each needs text after it, so a lone "1." or a bullet with nothing beside it is no label.
const LABEL = /^(\s*)(\S|\(?(\d{1,3}|[a-z]|[ivxlc]{2,6})[.)])\s+\S/i;

/** The list label `text` starts with, or null when it starts with none. */
export function listLabel(text: string): ListLabel | null {
  const match = LABEL.exec(text);
  if (!match) return null;
  const [, space, label, token] = match;
  // "(1)" and "1)" are labels, "(1." is not.
  if (label.startsWith("(") && !label.endsWith(")")) return null;
  const start = space.length;
  const end = start + label.length;
  if (token === undefined) {
    if (label in BULLETS) {
      return { start, end, kind: "bullet", numbering: BULLETS[label] };
    }
    return DASHES.test(label)
      ? { start, end, kind: "dash", numbering: null }
      : null;
  }
  return { start, end, kind: "ordered", numbering: ordinalNumbering(token) };
}

// An alphabetic list starts at "a", so "i" reads as the first roman numeral.
function ordinalNumbering(token: string): ListNumbering {
  if (/^\d+$/.test(token)) return "Decimal";
  const upper = token === token.toUpperCase();
  if (token.length > 1 || /^i$/i.test(token)) {
    return upper ? "UpperRoman" : "LowerRoman";
  }
  return upper ? "UpperAlpha" : "LowerAlpha";
}
