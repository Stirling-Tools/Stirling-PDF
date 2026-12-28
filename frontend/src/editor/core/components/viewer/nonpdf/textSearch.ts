export interface TextMatch {
  /** Index into the searched list. */
  item: number;
  start: number;
  end: number;
}

/** Bounds the work for a one-letter query over a huge file. */
export const MAX_MATCHES = 10_000;

/** Case-insensitive literal search. Empty for an empty query. */
export function findMatches(
  count: number,
  textAt: (item: number) => string,
  query: string,
): TextMatch[] {
  if (!query) return [];
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    "gi",
  );
  const matches: TextMatch[] = [];
  for (let item = 0; item < count; item++) {
    for (const match of textAt(item).matchAll(pattern)) {
      matches.push({
        item,
        start: match.index,
        end: match.index + match[0].length,
      });
      if (matches.length === MAX_MATCHES) return matches;
    }
  }
  return matches;
}
