import { useTranslation } from "react-i18next";
import apiClient from "@editor/services/apiClient";
import {
  createStandardErrorHandler,
  defineCustomTool,
  useToolOperation,
  CustomProcessorResult,
} from "@editor/hooks/tools/shared/useToolOperation";
import {
  fileOnlyMapping,
  type ToolEndpoint,
} from "@editor/hooks/tools/shared/toolApiMapping";
import {
  ClassifyRustParameters,
  defaultParameters,
} from "@editor/hooks/tools/classifyRust/useClassifyRustParameters";
import {
  closeDocAndFreeBuffer,
  getPdfiumModule,
  openRawDocumentSafe,
  saveRawDocument,
} from "@editor/services/pdfiumService";
import {
  classifyDocument,
  type RulesVerdict,
} from "@editor/services/rulesClassifier";
import { classifyFileHeuristically } from "@editor/services/heuristic/heuristicClassification";
import type { HeuristicResult } from "@editor/services/heuristic/types";
import {
  emitComparison,
  type ClassifierTimings,
  type ServerTiming,
} from "@editor/services/classifyComparison";
import { addServerTime, parseServerTiming } from "@editor/services/toolTiming";

export const CLASSIFY_RUST_ENDPOINT =
  "/api/v1/misc/classify-rust" satisfies ToolEndpoint;
/** The same classification running the browser's wasm module on the server's JVM. */
export const CLASSIFY_RUST_WASM_ENDPOINT = "/api/v1/misc/classify-rust-wasm";

interface BrowserRun {
  /** The input with the verdict stored in its metadata. */
  file: File;
  verdict: RulesVerdict;
  classifyMs: number;
  withSavingMs: number;
}

/**
 * Classifies `file` with the Rust wasm against the editor's own PDFium, and
 * returns it with the verdict stored in its metadata, as the pipeline step's
 * output is.
 */
export async function classifyInBrowser(file: File): Promise<BrowserRun> {
  const started = performance.now();
  const pdfium = await getPdfiumModule();
  const document = await openRawDocumentSafe(await file.arrayBuffer());
  try {
    const verdict = await classifyDocument(document, file.name, true);
    const classified = performance.now();
    const saved = await saveRawDocument(document);
    return {
      file: new File([saved], file.name, { type: "application/pdf" }),
      verdict,
      classifyMs: classified - started,
      withSavingMs: performance.now() - started,
    };
  } finally {
    closeDocAndFreeBuffer(pdfium, document);
  }
}

/** The verdict the server sends Base64-encoded in X-Stirling-Classification. */
export function decodeVerdict(header: unknown): RulesVerdict | null {
  if (typeof header !== "string" || header.length === 0) return null;
  try {
    const utf8 = Uint8Array.from(atob(header), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(utf8)) as RulesVerdict;
  } catch {
    return null;
  }
}

interface ServerRun {
  verdict: RulesVerdict | null;
  roundTripMs: number;
  classifyMs: number | null;
  withSavingMs: number | null;
}

async function classifyOnServer(
  file: File,
  endpoint: string,
): Promise<ServerRun> {
  const formData = new FormData();
  formData.append("fileInput", file);
  const started = performance.now();
  const response = await apiClient.post<Blob>(
    endpoint,
    formData,
    // A failure shows as the server's missing verdicts, not a toast.
    { responseType: "blob", suppressErrorToast: true },
  );
  const timing = response.headers?.["server-timing"];
  return {
    verdict: decodeVerdict(response.headers?.["x-stirling-classification"]),
    roundTripMs: performance.now() - started,
    classifyMs: parseServerTiming(timing, "classify"),
    withSavingMs: parseServerTiming(timing, "process"),
  };
}

function warnFailed(classifier: string, file: File, error: unknown): void {
  console.warn(`[classifyRust] ${classifier} failed on ${file.name}`, error);
}

// Every runner goes one file at a time, so their totals compare.

async function runTypescript(files: File[]) {
  const verdicts: (HeuristicResult | null)[] = [];
  const started = performance.now();
  for (const file of files) {
    verdicts.push(
      await classifyFileHeuristically(file).catch((error: unknown) => {
        warnFailed("TypeScript", file, error);
        return null;
      }),
    );
  }
  const ms = performance.now() - started;
  return {
    verdicts,
    timing: verdicts.some((verdict) => verdict !== null) ? ms : null,
  };
}

async function runRustInBrowser(files: File[]) {
  const verdicts: (RulesVerdict | null)[] = [];
  let classify = 0;
  let withSaving = 0;
  for (const file of files) {
    const started = performance.now();
    try {
      const run = await classifyInBrowser(file);
      verdicts.push(run.verdict);
      classify += run.classifyMs;
      withSaving += run.withSavingMs;
    } catch (error) {
      warnFailed("Rust in the browser", file, error);
      verdicts.push(null);
      const elapsed = performance.now() - started;
      classify += elapsed;
      withSaving += elapsed;
    }
  }
  const timing: ClassifierTimings["rustBrowser"] = verdicts.some(
    (verdict) => verdict !== null,
  )
    ? { classify, withSaving }
    : null;
  return { verdicts, timing };
}

async function runRustOnServer(
  files: File[],
  endpoint: string,
  classifier: string,
) {
  const verdicts: (RulesVerdict | null)[] = [];
  let answered = false;
  let roundTrip = 0;
  let classify: number | null = 0;
  let withSaving: number | null = 0;
  for (const file of files) {
    const started = performance.now();
    try {
      const run = await classifyOnServer(file, endpoint);
      answered = true;
      verdicts.push(run.verdict);
      roundTrip += run.roundTripMs;
      classify = addServerTime(classify, run.classifyMs);
      withSaving = addServerTime(withSaving, run.withSavingMs);
    } catch (error) {
      warnFailed(classifier, file, error);
      verdicts.push(null);
      roundTrip += performance.now() - started;
      classify = null;
      withSaving = null;
    }
  }
  const timing: ServerTiming | null = answered
    ? { roundTrip, classify, withSaving }
    : null;
  return { verdicts, timing };
}

/**
 * Classifies `files` with the TypeScript heuristic, the Rust wasm in the
 * browser, the Rust library on the server and the same wasm on the server's
 * JVM, timing each, and emits the comparison. Produces no files, so it can be
 * run again for a steady-state time.
 */
async function processFiles(
  _params: ClassifyRustParameters,
  files: File[],
): Promise<CustomProcessorResult> {
  const typescript = await runTypescript(files);
  const rustBrowser = await runRustInBrowser(files);
  const rustServer = await runRustOnServer(
    files,
    CLASSIFY_RUST_ENDPOINT,
    "Rust natively on the server",
  );
  const rustServerWasm = await runRustOnServer(
    files,
    CLASSIFY_RUST_WASM_ENDPOINT,
    "Rust as wasm on the server",
  );
  emitComparison({
    files: files.map((file, index) => ({
      fileName: file.name,
      typescript: typescript.verdicts[index],
      rustBrowser: rustBrowser.verdicts[index],
      rustServer: rustServer.verdicts[index],
      rustServerWasm: rustServerWasm.verdicts[index],
    })),
    timings: {
      typescript: typescript.timing,
      rustBrowser: rustBrowser.timing,
      rustServer: rustServer.timing,
      rustServerWasm: rustServerWasm.timing,
    },
  });
  // Every input was classified: without this, inputs with no output file are
  // marked as failed.
  return { files: [], consumedAllInputs: true };
}

export const classifyRustOperationConfig =
  defineCustomTool<ClassifyRustParameters>({
    customProcessor: processFiles,
    operationType: "classifyRust",
    // What a pipeline runs: the step always executes on the server.
    endpoints: [CLASSIFY_RUST_ENDPOINT],
    ...fileOnlyMapping(),
    defaultParameters,
  });

export const useClassifyRustOperation = () => {
  const { t } = useTranslation();
  return useToolOperation<ClassifyRustParameters>({
    ...classifyRustOperationConfig,
    getErrorMessage: createStandardErrorHandler(
      t("classifyRust.error.failed", "Failed to classify the PDF"),
    ),
  });
};
