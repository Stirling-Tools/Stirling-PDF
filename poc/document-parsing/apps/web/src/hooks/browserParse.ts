import type { StirlingDocument } from "../types";
import type { WorkerOut } from "../worker/fastWorker";

export interface BrowserParse {
  promise: Promise<StirlingDocument>;
  cancel: () => void;
}

// One worker per run, so cancelling is just terminate().
export function parseInBrowser(bytes: Uint8Array, onPage: (page: number, total: number) => void): BrowserParse {
  const worker = new Worker(new URL("../worker/fastWorker.ts", import.meta.url), { type: "module" });
  const promise = new Promise<StirlingDocument>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<WorkerOut>) => {
      const msg = e.data;
      // pdf.js running inside the worker also posts its own messages here; skip them.
      if (!msg || typeof msg.kind !== "string") return;
      if (msg.kind === "progress") return onPage(msg.page, msg.total);
      worker.terminate();
      if (msg.kind === "done") resolve(withBrowserRun(msg.result as StirlingDocument, msg.ms));
      else reject(new Error(msg.message));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "The browser parser crashed"));
    };
  });
  const copy = bytes.slice();
  worker.postMessage({ data: copy }, [copy.buffer]);
  return { promise, cancel: () => worker.terminate() };
}

function withBrowserRun(doc: StirlingDocument, ms: number): StirlingDocument {
  const run = { ...(doc.run ?? {}) };
  run.runtime = "browser";
  run.totalMs ??= Math.round(ms);
  return { ...doc, run };
}
