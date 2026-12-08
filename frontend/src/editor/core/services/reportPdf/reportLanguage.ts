import { rtlLanguages } from "@editor/i18n/languages";

const RIGHT_TO_LEFT = new Set(["ar", "fa", "he", "ur", "ps", "yi", "ckb"]);

/** True when a report in `language` reads right to left and lays its pages out mirrored. */
export function isRightToLeftLanguage(language: string): boolean {
  return (
    rtlLanguages.includes(language) ||
    RIGHT_TO_LEFT.has(language.split(/[-_]/)[0].toLowerCase())
  );
}

/** Capitals by `language`'s rules: Turkish dotted İ, Greek capitals without accents. */
export function upperCase(text: string, language: string): string {
  try {
    return text.toLocaleUpperCase(language);
  } catch {
    return text.toUpperCase();
  }
}

/** A date and time as people reading `language` write it, or `value` itself when it is not a date. */
export function formatDateTime(
  value: string | number | null | undefined,
  language: string,
): string {
  if (value === null || value === undefined || value === "") return "--";
  const time = typeof value === "number" ? value : Date.parse(value);
  if (Number.isNaN(time)) return String(value);
  try {
    return new Date(time).toLocaleString(language);
  } catch {
    return new Date(time).toLocaleString();
  }
}
