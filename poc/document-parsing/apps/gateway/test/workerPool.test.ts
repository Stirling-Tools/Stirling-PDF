import { afterEach, describe, expect, it } from "vitest";
import { ParseTimeoutError, WorkerPool } from "../src/workerPool.js";

const spec = { url: new URL("./fixtures/echoWorker.mjs", import.meta.url), execArgv: [] };
let pool: WorkerPool | null = null;

afterEach(async () => {
  await pool?.close();
  pool = null;
});

describe("WorkerPool", () => {
  it("runs jobs across workers, more jobs than workers", async () => {
    pool = new WorkerPool(2, 2_000, spec);
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) => pool!.run(new Uint8Array(n))));
    expect(results.map((r) => (r as unknown as { size: number }).size)).toEqual([1, 2, 3, 4, 5]);
  });

  it("passes worker errors through", async () => {
    pool = new WorkerPool(1, 2_000, spec);
    await expect(pool.run(Uint8Array.of(2))).rejects.toThrow("boom");
  });

  it("times out a stuck parse, respawns the worker and keeps serving", async () => {
    pool = new WorkerPool(1, 200, spec);
    await expect(pool.run(Uint8Array.of(1))).rejects.toBeInstanceOf(ParseTimeoutError);
    const next = await pool.run(Uint8Array.of(0, 0, 0));
    expect((next as unknown as { size: number }).size).toBe(3);
  });
});
