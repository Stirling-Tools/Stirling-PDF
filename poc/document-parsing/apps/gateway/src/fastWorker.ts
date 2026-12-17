import { parentPort } from "node:worker_threads";
import { fastParser } from "./fastParser.js";

interface Job {
  id: number;
  data: Uint8Array;
}

parentPort?.on("message", async (job: Job) => {
  try {
    const result = await fastParser.parsePdf(job.data);
    parentPort?.postMessage({ id: job.id, ok: true, result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    parentPort?.postMessage({ id: job.id, ok: false, error: message });
  }
});
