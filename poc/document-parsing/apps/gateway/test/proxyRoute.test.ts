import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { fastParser } from "../src/fastParser.js";
import { validDoc } from "./fixtures/validDoc.js";
import { multipart, testConfig, TINY_PDF } from "./helpers.js";

const servers: FastifyInstance[] = [];

interface Seen {
  query?: Record<string, string>;
  bytes?: number;
  type?: string;
}

// A stand-in engine that records what the gateway streamed to it.
async function fakeEngine(seen: Seen, reply: unknown): Promise<string> {
  const engine = Fastify();
  engine.addContentTypeParser("multipart/form-data", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
  engine.post("/feature/:op", async (req) => {
    seen.query = req.query as Record<string, string>;
    seen.type = req.headers["content-type"];
    seen.bytes = Buffer.isBuffer(req.body) ? req.body.length : JSON.stringify(req.body).length;
    return { op: (req.params as { op: string }).op, body: Buffer.isBuffer(req.body) ? null : req.body };
  });
  engine.post("/parse", async (req) => {
    seen.query = req.query as Record<string, string>;
    seen.bytes = (req.body as Buffer).length;
    seen.type = req.headers["content-type"];
    return reply;
  });
  servers.push(engine);
  return engine.listen({ port: 0, host: "127.0.0.1" });
}

async function gateway(engineUrl: string): Promise<FastifyInstance> {
  const app = await buildApp({ config: testConfig({ engineUrl }), runFast: async () => validDoc(), validate: fastParser.validate });
  servers.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("POST /api/parse through the real engine proxy", () => {
  it("streams the multipart body and query to the engine and returns its JSON", async () => {
    const seen: Seen = {};
    const app = await gateway(await fakeEngine(seen, validDoc("layout-pp")));
    const { body, contentType } = multipart(TINY_PDF);
    const res = await app.inject({ method: "POST", url: "/api/parse?mode=layout&runtime=server&layoutModel=pp", payload: body, headers: { "content-type": contentType } });
    expect(res.statusCode).toBe(200);
    expect(seen).toMatchObject({ query: { mode: "layout", layoutModel: "pp", runtime: "server" }, bytes: body.length, type: contentType });
    expect(res.json().run.notes).toEqual([]);
  });

  it("keeps an invalid engine result and lists the schema problems in run.notes", async () => {
    const bad = { ...validDoc("ocr-rapid"), blocks: [{ id: "x", type: "banana", page: 1, order: 0, text: "" }] };
    const app = await gateway(await fakeEngine({}, bad));
    const { body, contentType } = multipart(TINY_PDF);
    const res = await app.inject({ method: "POST", url: "/api/parse?mode=ocr", payload: body, headers: { "content-type": contentType } });
    expect(res.statusCode).toBe(200);
    expect(res.json().blocks).toHaveLength(1);
    expect(res.json().run.notes.join(" ")).toMatch(/Schema check: \/blocks\/0\/type/);
  });
});

describe("POST /api/feature/:op through the real engine proxy", () => {
  it("streams multipart uploads to /feature/<op> with the query", async () => {
    const seen: Seen = {};
    const app = await gateway(await fakeEngine(seen, {}));
    const { body, contentType } = multipart(TINY_PDF);
    const res = await app.inject({ method: "POST", url: "/api/feature/redact?ocr=1", payload: body, headers: { "content-type": contentType } });
    expect(res.statusCode).toBe(200);
    expect(res.json().op).toBe("redact");
    expect(seen).toMatchObject({ query: { ocr: "1" }, bytes: body.length, type: contentType });
  });

  it("re-sends JSON bodies and refuses unknown features", async () => {
    const seen: Seen = {};
    const app = await gateway(await fakeEngine(seen, {}));
    const payload = { schema: { type: "object" }, blocks: [{ id: "p1-b1", text: "x" }] };
    const res = await app.inject({ method: "POST", url: "/api/feature/extract-llm", payload });
    expect(res.json()).toEqual({ op: "extract-llm", body: payload });
    const bad = await app.inject({ method: "POST", url: "/api/feature/shell", payload });
    expect(bad.statusCode).toBe(404);
  });
});
