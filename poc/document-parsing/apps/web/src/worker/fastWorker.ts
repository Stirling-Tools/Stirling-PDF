/// <reference lib="webworker" />
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { configureFastParser, parsePdf } from "../lib/fastParser";

export type WorkerIn = { data: Uint8Array };
export type WorkerOut =
  | { kind: "progress"; page: number; total: number }
  | { kind: "done"; result: unknown; ms: number }
  | { kind: "error"; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
configureFastParser(pdfWorkerUrl);

ctx.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const started = performance.now();
  try {
    const result = await parsePdf(e.data.data, (page, total) => ctx.postMessage({ kind: "progress", page, total } satisfies WorkerOut));
    ctx.postMessage({ kind: "done", result, ms: performance.now() - started } satisfies WorkerOut);
  } catch (err) {
    ctx.postMessage({ kind: "error", message: err instanceof Error ? err.message : String(err) } satisfies WorkerOut);
  }
};
