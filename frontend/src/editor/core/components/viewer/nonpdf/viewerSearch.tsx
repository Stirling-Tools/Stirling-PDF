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

/** Lower-cases while keeping a per-unit map back to the original text offsets. */
function normalizeWithOffsets(text: string): NormalizedText {
  const chunks: string[] = [];
  const charStart: number[] = [];
  const charEnd: number[] = [];
  let originalIndex = 0;

  for (const char of text) {
    const lower = char.toLowerCase();
    const end = originalIndex + char.length;
    chunks.push(lower);
    for (let i = 0; i < lower.length; i += 1) {
      charStart.push(originalIndex);
      charEnd.push(end);
    }
    originalIndex = end;
  }

  return { text: chunks.join(""), charStart, charEnd };
}

/** Wraps every case-insensitive occurrence of query so virtualized rows show why they matched. */
export function highlightMatches(text: string, query: string): React.ReactNode {
  const needle = query.trim().toLowerCase();
  if (!needle) return text;

  const haystack = normalizeWithOffsets(text);
  const parts: React.ReactNode[] = [];
  let from = 0;
  let normalizedFrom = 0;
  let at = haystack.text.indexOf(needle, normalizedFrom);

  while (at !== -1) {
    const originalStart = haystack.charStart[at] ?? text.length;
    const originalEnd = haystack.charEnd[at + needle.length - 1] ?? text.length;
    if (originalStart > from) {
      parts.push(text.slice(from, originalStart));
    }
    parts.push(
      <mark key={`${at}:${originalStart}`} style={MARK_STYLE}>
        {text.slice(originalStart, originalEnd)}
      </mark>,
    );
    from = originalEnd;
    normalizedFrom = at + needle.length;
    at = haystack.text.indexOf(needle, normalizedFrom);
  }

  if (from < text.length) parts.push(text.slice(from));
  return parts.length > 0 ? parts : text;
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
