export type SyntaxLanguage = "json" | "markup";

export interface SyntaxToken {
  text: string;
  /** Names a `--code-*` colour; undefined for plain text. */
  kind?: "property" | "string" | "number" | "keyword" | "type" | "comment";
}

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
const MARKUP_TOKEN =
  /(<!--.*?(?:-->|$))|(<\/?[\w:.-]+|\/?>|<[?!][\w-]*|\?>)|([\w:.-]+)(?==["'])|("[^"]*"|'[^']*')/g;

function jsonKind(match: RegExpExecArray): SyntaxToken["kind"] {
  if (match[1]) return match[2] ? "property" : "string";
  return match[3] ? "number" : "keyword";
}

function markupKind(match: RegExpExecArray): SyntaxToken["kind"] {
  if (match[1]) return "comment";
  if (match[2]) return "type";
  return match[3] ? "property" : "string";
}

/**
 * Colours one line at a time so a virtualised view only pays for what is on
 * screen. A construct spanning lines, such as a long comment, is coloured on its
 * first line only.
 */
export function tokenizeLine(
  line: string,
  language: SyntaxLanguage | undefined,
): SyntaxToken[] {
  if (!language) return [{ text: line }];
  const pattern = new RegExp(language === "json" ? JSON_TOKEN : MARKUP_TOKEN);
  const kindOf = language === "json" ? jsonKind : markupKind;
  const tokens: SyntaxToken[] = [];
  let end = 0;
  for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
    if (m.index > end) tokens.push({ text: line.slice(end, m.index) });
    tokens.push({ text: m[0], kind: kindOf(m) });
    end = m.index + m[0].length;
  }
  if (end < line.length) tokens.push({ text: line.slice(end) });
  return tokens;
}
