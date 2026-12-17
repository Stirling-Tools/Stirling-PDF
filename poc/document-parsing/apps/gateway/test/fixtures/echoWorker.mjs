import { parentPort } from "node:worker_threads";

// Test worker: byte 0 picks the behaviour (0 ok, 1 hang, 2 throw).
parentPort.on("message", ({ id, data }) => {
  if (data[0] === 1) return;
  if (data[0] === 2) return parentPort.postMessage({ id, ok: false, error: "boom" });
  parentPort.postMessage({ id, ok: true, result: { schema: "stirling.document", size: data.length } });
});
