import { Worker } from "node:worker_threads";
import type { StirlingDocument } from "./types.js";

export class ParseTimeoutError extends Error {
  constructor(ms: number) {
    super(`Fast parse took longer than ${Math.round(ms / 1000)} s and was stopped`);
  }
}

interface Job {
  id: number;
  data: Uint8Array;
  resolve: (doc: StirlingDocument) => void;
  reject: (err: Error) => void;
}

interface Slot {
  worker: Worker | null;
  job: Job | null;
  timer: NodeJS.Timeout | null;
}

interface WorkerReply {
  id: number;
  ok: boolean;
  result?: StirlingDocument;
  error?: string;
}

// Under tsx (dev) the worker goes through a shim that registers tsx; the build uses plain JS.
function defaultWorkerSpec(): { url: URL; execArgv: string[] } {
  const underTsx = import.meta.url.endsWith(".ts");
  const url = new URL(underTsx ? "../scripts/fastWorkerDev.mjs" : "./fastWorker.js", import.meta.url);
  return { url, execArgv: [] };
}

export class WorkerPool {
  private readonly slots: Slot[];
  private readonly queue: Job[] = [];
  private nextId = 1;

  constructor(
    size: number,
    private readonly timeoutMs: number,
    private readonly spec = defaultWorkerSpec(),
  ) {
    this.slots = Array.from({ length: Math.max(1, size) }, () => ({ worker: null, job: null, timer: null }));
  }

  get size(): number {
    return this.slots.length;
  }

  run(data: Uint8Array): Promise<StirlingDocument> {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, data: new Uint8Array(data), resolve, reject });
      this.pump();
    });
  }

  async close(): Promise<void> {
    await Promise.all(this.slots.map((s) => s.worker?.terminate()));
    this.slots.forEach((s) => (s.worker = null));
  }

  private pump(): void {
    const slot = this.slots.find((s) => !s.job);
    const job = slot ? this.queue.shift() : undefined;
    if (!slot || !job) return;
    this.start(slot, job);
    this.pump();
  }

  private start(slot: Slot, job: Job): void {
    slot.worker ??= this.spawn(slot);
    slot.job = job;
    slot.timer = setTimeout(() => this.fail(slot, new ParseTimeoutError(this.timeoutMs), true), this.timeoutMs);
    slot.worker.postMessage({ id: job.id, data: job.data }, [job.data.buffer as ArrayBuffer]);
  }

  private spawn(slot: Slot): Worker {
    const worker = new Worker(this.spec.url, { execArgv: this.spec.execArgv });
    worker.on("message", (reply: WorkerReply) => this.onReply(slot, reply));
    // A replaced worker's late events must not touch the slot's next job.
    worker.on("error", (err) => {
      if (slot.worker === worker) this.fail(slot, err, true);
    });
    worker.on("exit", () => {
      if (slot.worker !== worker) return;
      slot.worker = null;
      if (slot.job) this.fail(slot, new Error("Fast parser worker exited unexpectedly"), false);
    });
    return worker;
  }

  private onReply(slot: Slot, reply: WorkerReply): void {
    const job = slot.job;
    if (!job || job.id !== reply.id) return;
    this.finish(slot);
    if (reply.ok && reply.result) job.resolve(reply.result);
    else job.reject(new Error(reply.error ?? "Fast parse failed"));
  }

  private fail(slot: Slot, err: Error, kill: boolean): void {
    const job = slot.job;
    if (kill && slot.worker) {
      void slot.worker.terminate();
      slot.worker = null;
    }
    this.finish(slot);
    job?.reject(err);
  }

  private finish(slot: Slot): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.job = null;
    queueMicrotask(() => this.pump());
  }
}
