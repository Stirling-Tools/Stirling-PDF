export interface DetectionSummary {
  total: number;
  byType: Record<string, number>;
  pagesWithFields: number;
  occupied: number;
  unchecked: number;
}

const SUMMARY_EVENT = "stirling:form-detection:summary";

export function emitSummary(summary: DetectionSummary): void {
  window.dispatchEvent(new CustomEvent(SUMMARY_EVENT, { detail: summary }));
}

export function onSummary(cb: (s: DetectionSummary) => void): () => void {
  const handler = (e: Event) =>
    cb((e as CustomEvent).detail as DetectionSummary);
  window.addEventListener(SUMMARY_EVENT, handler);
  return () => window.removeEventListener(SUMMARY_EVENT, handler);
}

/** Parse the server's X-Stirling-Detected-Fields header; a missing or bad one shows nothing. */
export function parseSummary(header: unknown): DetectionSummary | null {
  if (typeof header !== "string" || header.length === 0) return null;
  try {
    const raw = JSON.parse(header) as Partial<DetectionSummary>;
    if (typeof raw.total !== "number") return null;
    return {
      total: raw.total,
      byType: raw.byType ?? {},
      pagesWithFields: raw.pagesWithFields ?? 0,
      occupied: raw.occupied ?? 0,
      unchecked: raw.unchecked ?? 0,
    };
  } catch {
    return null;
  }
}
