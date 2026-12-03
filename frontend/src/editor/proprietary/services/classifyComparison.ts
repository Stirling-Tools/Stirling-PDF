import type { HeuristicResult } from "@editor/services/heuristic/types";
import type { RulesVerdict } from "@editor/services/rulesClassifier";

/** One file's verdict from each classifier, null where that classifier gave none. */
export interface FileVerdicts {
  fileName: string;
  typescript: HeuristicResult | null;
  rustBrowser: RulesVerdict | null;
  /**
   * The native library on the server; also null when the server's verdict
   * header was not readable (a cross-origin backend).
   */
  rustServer: RulesVerdict | null;
  /** The browser's wasm module, run on the server's JVM; null as for `rustServer`. */
  rustServerWasm: RulesVerdict | null;
}

/**
 * Each classifier's total over every file, in ms. `classify` is opening and
 * classifying; `withSaving` adds saving the PDF with the verdict in its
 * metadata. A classifier is null when it gave no verdict for any file.
 */
export interface ClassifierTimings {
  typescript: number | null;
  rustBrowser: { classify: number; withSaving: number } | null;
  rustServer: ServerTiming | null;
  rustServerWasm: ServerTiming | null;
}

export interface ServerTiming {
  /** Includes uploading and downloading the file. */
  roundTrip: number;
  /** From the responses' Server-Timing; null when one was not readable (a cross-origin backend). */
  classify: number | null;
  withSaving: number | null;
}

export interface ClassifyComparison {
  files: FileVerdicts[];
  timings: ClassifierTimings;
}

function equalLabels(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((label, index) => label === b[index]);
}

/**
 * Whether every classifier that gave a verdict gave the same labels in the
 * same order; null when fewer than two gave one.
 */
export function sameLabels(file: FileVerdicts): boolean | null {
  const labels = [
    file.typescript,
    file.rustBrowser,
    file.rustServer,
    file.rustServerWasm,
  ]
    .filter((verdict) => verdict !== null)
    .map((verdict) => verdict.labels);
  if (labels.length < 2) return null;
  return labels.every((each) => equalLabels(each, labels[0]));
}

const COMPARISON_EVENT = "stirling:classify-comparison";

export function emitComparison(comparison: ClassifyComparison): void {
  window.dispatchEvent(
    new CustomEvent<ClassifyComparison>(COMPARISON_EVENT, {
      detail: comparison,
    }),
  );
}

export function onComparison(
  callback: (comparison: ClassifyComparison) => void,
): () => void {
  const handler = (event: Event) =>
    callback((event as CustomEvent<ClassifyComparison>).detail);
  window.addEventListener(COMPARISON_EVENT, handler);
  return () => window.removeEventListener(COMPARISON_EVENT, handler);
}
