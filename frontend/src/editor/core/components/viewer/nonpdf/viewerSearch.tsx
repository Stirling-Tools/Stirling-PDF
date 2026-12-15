import React from "react";

const MARK_STYLE: React.CSSProperties = {
  background: "var(--mantine-color-yellow-3)",
  color: "var(--mantine-color-dark-9)",
  borderRadius: 2,
  padding: 0,
};

interface NormalizedText {
  text: string;
  /** Original start/end offsets for the original code point behind each normalized unit. */
  charStart: number[];
  charEnd: number[];
}

/** Lower-cases the whole string while keeping a per-unit map back to original offsets. */
function normalizeWithOffsets(text: string): NormalizedText {
  const normalized = text.toLowerCase();
  const charStart: number[] = [];
  const charEnd: number[] = [];
  let originalIndex = 0;
  let normalizedIndex = 0;

  for (const char of text) {
    const end = originalIndex + char.length;
    // Context-sensitive lowercasing (e.g. final sigma) changes a character but
    // not its length, so per-character lengths still map to whole-string output.
    const span = Math.min(
      char.toLowerCase().length,
      normalized.length - normalizedIndex,
    );
    for (let i = 0; i < span; i += 1) {
      charStart.push(originalIndex);
      charEnd.push(end);
    }
    normalizedIndex += span;
    originalIndex = end;
  }
  while (normalizedIndex < normalized.length) {
    charStart.push(text.length);
    charEnd.push(text.length);
    normalizedIndex += 1;
  }

  return { text: normalized, charStart, charEnd };
}

/** Wraps every case-insensitive occurrence of query so virtualized rows show why they matched. */
export function highlightMatches(text: string, query: string): React.ReactNode {
  const needle = query.trim().toLowerCase();
  if (!needle) return text;

  const haystack = normalizeWithOffsets(text);
  const ranges: Array<{ start: number; end: number }> = [];
  let normalizedFrom = 0;
  let at = haystack.text.indexOf(needle, normalizedFrom);

  while (at !== -1) {
    const originalStart = haystack.charStart[at] ?? text.length;
    const originalEnd = haystack.charEnd[at + needle.length - 1] ?? text.length;
    if (originalEnd > originalStart) {
      const last = ranges[ranges.length - 1];
      if (last && originalStart < last.end) {
        last.end = Math.max(last.end, originalEnd);
      } else {
        ranges.push({ start: originalStart, end: originalEnd });
      }
    }
    normalizedFrom = at + needle.length;
    at = haystack.text.indexOf(needle, normalizedFrom);
  }

  if (ranges.length === 0) return text;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const range of ranges) {
    if (range.start > from) {
      parts.push(text.slice(from, range.start));
    }
    parts.push(
      <mark key={`${range.start}:${range.end}`} style={MARK_STYLE}>
        {text.slice(range.start, range.end)}
      </mark>,
    );
    from = range.end;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** Row indexes (in display order) with at least one cell containing the query. */
export function findCsvMatches(
  rows: readonly (readonly string[])[],
  query: string,
): number[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: number[] = [];
  rows.forEach((row, index) => {
    if (row.some((cell) => cell.toLowerCase().includes(needle))) {
      matches.push(index);
    }
  });
  return matches;
}

/** First displayed column containing the query, or -1 when the row has no matching cell. */
export function findCsvMatchColumn(
  row: readonly string[],
  query: string,
): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return -1;
  return row.findIndex((cell) => cell.toLowerCase().includes(needle));
}
