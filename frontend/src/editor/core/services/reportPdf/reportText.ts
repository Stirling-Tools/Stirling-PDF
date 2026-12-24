import type { PdfiumFont } from "@editor/services/pdfiumDocBuilder";

// Scripts written without spaces between words: a line may break between any two words.
const NO_SPACE_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303F\uFF00-\uFFEF]/u;
// Tibetan breaks after the tsheg and shad that end its syllables and clauses.
const ENDS_TIBETAN_SYLLABLE = /[་།༎]$/;
// Closing brackets and stops never start a line (CSS Text 3 line-break: strict, simplified).
const NEVER_STARTS_LINE =
  /^[\p{Pe}\p{Pf}、。，．・：；！？‼⁇⁈⁉ー々ゝゞ,.:;!?%‰)\]}]/u;
const NEVER_ENDS_LINE = /[\p{Ps}\p{Pi}]$/u;
const WHITESPACE = /^\s+$/u;

const words =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;
const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function segmentsOf(text: string): string[] {
  if (!words) return text.split(/(\s+)/).filter((part) => part.length > 0);
  return Array.from(words.segment(text), (part) => part.segment);
}

function breaksBetween(before: string, after: string): boolean {
  if (WHITESPACE.test(after)) return false;
  if (NEVER_STARTS_LINE.test(after) || NEVER_ENDS_LINE.test(before)) {
    return false;
  }
  if (WHITESPACE.test(before) || ENDS_TIBETAN_SYLLABLE.test(before)) {
    return true;
  }
  return (
    NO_SPACE_SCRIPT.test(before.at(-1) ?? "") ||
    NO_SPACE_SCRIPT.test(after[0] ?? "")
  );
}

/** `paragraph` cut into the pieces a line may end after; each keeps its trailing space. */
function breakUnits(paragraph: string): string[] {
  const units: string[] = [];
  let previous = "";
  for (const segment of segmentsOf(paragraph)) {
    if (units.length > 0 && !breaksBetween(previous, segment)) {
      units[units.length - 1] += segment;
    } else {
      units.push(segment);
    }
    previous = segment;
  }
  return units;
}

/** Splits `unit` between characters into lines no wider than maxWidth, for a word that fits no line. */
function splitLongUnit(
  unit: string,
  fits: (text: string) => boolean,
): { lines: string[]; rest: string } {
  const lines: string[] = [];
  let line = "";
  const parts = graphemes
    ? Array.from(graphemes.segment(unit), (part) => part.segment)
    : [...unit];
  for (const part of parts) {
    if (line.length > 0 && !fits(line + part)) {
      lines.push(line);
      line = part;
    } else {
      line += part;
    }
  }
  return { lines, rest: line };
}

/**
 * Breaks text into lines no wider than maxWidth; each newline in the input starts a new line.
 * Lines break at spaces, and between words of scripts written without them (Chinese, Japanese,
 * Thai), never before a closing bracket or stop. A word wider than a line is split between
 * characters.
 */
export const wrapText = (
  text: string,
  font: PdfiumFont,
  fontSize: number,
  maxWidth: number,
): string[] => {
  const fits = (value: string) =>
    font.widthOfTextAtSize(value.trimEnd(), fontSize) <= maxWidth;
  const lines: string[] = [];

  for (const paragraph of text.split(/\r?\n/)) {
    const trimmed = paragraph.trim();
    if (trimmed.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const unit of breakUnits(trimmed)) {
      if (fits(line + unit)) {
        line += unit;
        continue;
      }
      if (line.trim().length > 0) lines.push(line.trimEnd());
      line = "";
      if (fits(unit)) {
        line = unit;
      } else {
        const split = splitLongUnit(unit.trimEnd(), fits);
        lines.push(...split.lines);
        line = split.rest;
      }
    }
    if (line.trim().length > 0) lines.push(line.trimEnd());
  }

  return lines;
};
