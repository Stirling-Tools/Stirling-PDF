// Short words that make up much of any prose in these languages; OCR read from garbled pixels finds few.
const FUNCTION_WORDS = new Set(
  `the of and to a in is it that for on with as was be by at this are or from an not have has but
  which you your we our they their will can all if no one more other than were been there its also may
  de la le les et des du un une est en que qui dans pour pas sur au aux par ce il elle se sont ou avec
  plus son sa ses nous vous der die das und den von zu mit sich ist im dem nicht ein eine auf für als
  auch es an werden aus er hat dass sie nach bei um am sind noch wie einem einer el los las y del se por
  con para una su al lo como más pero sus son ya o di che è e per non gli si da della nel alla dei os as
  do da dos das em um uma com não na no mais ao pelo pela het een van dat op te zijn voor niet met als er
  maar om aan ook bij och att det som är av för med till inte har på om ett var ja jeg er og til ikke af
  i w z się do nie że to jest od jak po za co v ve je și în cu din care este nu bir bu ile için olarak
  çok az és hogy nem egy is meg dan yang ini itu dengan untuk tidak dari`.split(
    /\s+/,
  ),
);

// Two-letter-or-shorter words real text often has; other short pieces are usually specks read as letters.
const SHORT_WORDS = new Set(
  `a i to of in is it on at by or an as be we he no so up do if me my us mr ms dr st vs la le de et en du un il à y o e`.split(
    " ",
  ),
);

const EDGE_PUNCTUATION =
  /^[.,;:!?"'()[\]{}<>«»\-–—_/\\|*]+|[.,;:!?"'()[\]{}<>«»\-–—_/\\|*]+$/g;
const LATIN_LETTER = /\p{Script=Latin}/u;
const CJK_LETTER =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const VOWEL = /[aeiouyàáâäèéêëìíîïòóôöùúûü]/i;
// Codes such as "10.8MB", "A7", "3rd", "SW1Y" or "19DB07D": letters and digits that belong together.
const CODE =
  /^(?:[\d.,:/%$€£+-]*[A-Za-z]{0,3}|[A-Za-z]{1,4}[\d.,:/-]+|\d+(?:st|nd|rd|th)|(?=[A-Z-]*\d)[A-Z\d-]+)$/;
const ADDRESS = /^(?:\S+@\S+\.\w+|https?:\S+|www\.\S+)$/i;

export interface OcrTextStats {
  /** Tokens with at least one letter. */
  words: number;
  /** Share of all tokens that look like misread specks or shapes. */
  junkShare: number;
  /** Share of words that are common function words. */
  functionWordShare: number;
  /** Most letters are Latin, so the word lists apply. */
  latin: boolean;
  /** Share of letters that are Chinese, Japanese or Korean. */
  cjkShare: number;
}

function isJunk(core: string): boolean {
  if (!core) return true;
  if (ADDRESS.test(core) || CJK_LETTER.test(core)) return false;
  const chars = [...core];
  const letters = chars.filter((c) => /\p{L}/u.test(c));
  const digits = chars.filter((c) => /\p{N}/u.test(c));
  const other = chars.length - letters.length - digits.length;
  if (letters.length && digits.length && !CODE.test(core)) return true;
  if (other > chars.length / 2) return true;
  const allLatin = letters.every((c) => LATIN_LETTER.test(c));
  if (allLatin && letters.length >= 4 && !letters.some((c) => VOWEL.test(c)))
    return true;
  if (letters.length >= 3 && /\p{Ll}\p{Lu}\p{Ll}/u.test(core)) return true;
  return (
    chars.length <= 2 &&
    digits.length < chars.length &&
    !SHORT_WORDS.has(core.toLowerCase())
  );
}

/** How much of a page's OCR text reads like words. */
export function ocrTextStats(text: string): OcrTextStats {
  const tokens = text.split(/\s+/).filter(Boolean);
  let junk = 0;
  let words = 0;
  let functionWords = 0;
  let latinLetters = 0;
  let otherLetters = 0;
  let cjkLetters = 0;
  for (const token of tokens) {
    const core = token.replace(EDGE_PUNCTUATION, "");
    if (isJunk(core)) junk++;
    if (!/\p{L}/u.test(core)) continue;
    words++;
    if (FUNCTION_WORDS.has(core.toLowerCase())) functionWords++;
    for (const c of core) {
      if (!/\p{L}/u.test(c)) continue;
      if (LATIN_LETTER.test(c)) latinLetters++;
      else otherLetters++;
      if (CJK_LETTER.test(c)) cjkLetters++;
    }
  }
  const letters = latinLetters + otherLetters;
  return {
    words,
    junkShare: tokens.length ? junk / tokens.length : 0,
    functionWordShare: words ? functionWords / words : 0,
    latin: latinLetters >= otherLetters,
    cjkShare: letters ? cjkLetters / letters : 0,
  };
}

// Prose with almost no function words: a page read upside down or with another language's model.
const GIBBERISH_MIN_WORDS = 60;
const GIBBERISH_MAX_FUNCTION_WORDS = 0.1;
const GIBBERISH_MIN_JUNK = 0.15;
// Mostly specks and fragments: too few pixels to read.
const UNREADABLE_MIN_WORDS = 30;
const UNREADABLE_MIN_JUNK = 0.4;
/** Junk share past which speckled pixels are blamed, as speckle alone does not spoil OCR. */
export const SPECKLED_MIN_JUNK = 0.1;
const CJK_MAX_SHARE = 0.05;

/** Whether the text alone shows the OCR read the page wrongly. */
export function textLooksGarbled(stats: OcrTextStats): boolean {
  if (!stats.latin) return false;
  const gibberish =
    stats.words >= GIBBERISH_MIN_WORDS &&
    stats.cjkShare < CJK_MAX_SHARE &&
    stats.functionWordShare < GIBBERISH_MAX_FUNCTION_WORDS &&
    stats.junkShare > GIBBERISH_MIN_JUNK;
  const unreadable =
    stats.words >= UNREADABLE_MIN_WORDS &&
    stats.junkShare >= UNREADABLE_MIN_JUNK;
  return gibberish || unreadable;
}
