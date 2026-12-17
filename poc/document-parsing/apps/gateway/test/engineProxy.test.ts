import { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { proxyParse } from "../src/engineProxy.js";

let engine: FastifyInstance | null = null;

async function fakeEngine(status = 200): Promise<string> {
  engine = Fastify();
  engine.addContentTypeParser("multipart/form-data", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
  engine.post("/parse", async (req, reply) => {
    const q = req.query as Record<string, string>;
    const size = (req.body as Buffer).length;
    if (status !== 200) return reply.code(status).send({ detail: "model not loaded" });
    return { schema: "stirling.document", mode: q.mode, size, type: req.headers["content-type"] };
  });
  return engine.listen({ port: 0, host: "127.0.0.1" });
}

afterEach(async () => {
  await engine?.close();
  engine = null;
});

const base = { contentType: "multipart/form-data; boundary=x", maxBytes: 1024, timeoutMs: 5_000 };

describe("proxyParse", () => {
  it("streams the body and query to the engine", async () => {
    const url = await fakeEngine();
    const out = (await proxyParse({ ...base, engineUrl: url, query: new URLSearchParams({ mode: "ocr" }), body: Readable.from([Buffer.alloc(100)]) })) as Record<string, unknown>;
    expect(out).toMatchObject({ mode: "ocr", size: 100, type: base.contentType });
  });

  it("maps engine errors and keeps the engine detail", async () => {
    const url = await fakeEngine(503);
    await expect(
      proxyParse({ ...base, engineUrl: url, query: new URLSearchParams(), body: Readable.from([Buffer.alloc(1)]) }),
    ).rejects.toMatchObject({ status: 502, detail: "model not loaded" });
  });

  it("reports an unreachable engine clearly", async () => {
    await expect(
      proxyParse({ ...base, engineUrl: "http://127.0.0.1:9", query: new URLSearchParams(), body: Readable.from([Buffer.alloc(1)]) }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it("stops oversized uploads with 413", async () => {
    const url = await fakeEngine();
    await expect(
      proxyParse({ ...base, engineUrl: url, query: new URLSearchParams(), body: Readable.from([Buffer.alloc(800), Buffer.alloc(800)]) }),
    ).rejects.toMatchObject({ status: 413 });
  });
});
