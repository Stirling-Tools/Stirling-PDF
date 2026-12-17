import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp, type AppDeps } from "../src/app.js";
import { mergeCapabilities } from "../src/capabilities.js";
import { fastParser } from "../src/fastParser.js";
import { HttpError } from "../src/httpError.js";
import { validDoc } from "./fixtures/validDoc.js";
import { makeSamplesDir, multipart, testConfig, TINY_PDF } from "./helpers.js";

let app: FastifyInstance | null = null;

async function build(over: Partial<AppDeps> = {}, configOver = {}): Promise<FastifyInstance> {
  app = await buildApp({
    config: testConfig(configOver),
    runFast: async () => validDoc(),
    validate: fastParser.validate,
    ...over,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = null;
});

describe("samples", () => {
  it("lists manifest entries, counts pages and drops bad rows", async () => {
    const a = await build({}, { samplesDir: await makeSamplesDir() });
    const res = await a.inject({ url: "/api/samples" });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list.map((s: { id: string }) => s.id)).toEqual(["invoice", "escape"]);
    expect(list[0]).toMatchObject({ title: "Invoice", tags: ["fields"], pages: 2, bestModes: ["fast", "tables"] });
    expect(list[0]).not.toHaveProperty("file");
  });

  it("returns [] when the samples folder is missing", async () => {
    const res = await (await build()).inject({ url: "/api/samples" });
    expect(res.json()).toEqual([]);
  });

  it("serves the PDF and refuses manifest paths outside the folder", async () => {
    const a = await build({}, { samplesDir: await makeSamplesDir() });
    const ok = await a.inject({ url: "/api/samples/invoice/pdf" });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("application/pdf");
    expect(ok.rawPayload.equals(TINY_PDF)).toBe(true);
    expect((await a.inject({ url: "/api/samples/escape/pdf" })).statusCode).toBe(404);
    expect((await a.inject({ url: "/api/samples/nope/pdf" })).statusCode).toBe(404);
  });

  it("serves precomputed results and 404s unknown or unsafe modes", async () => {
    const a = await build({}, { samplesDir: await makeSamplesDir() });
    expect((await a.inject({ url: "/api/samples/invoice/result/fast" })).json()).toEqual({ schema: "stirling.document" });
    expect((await a.inject({ url: "/api/samples/invoice/result/layout" })).statusCode).toBe(404);
    expect((await a.inject({ url: "/api/samples/invoice/result/..%2Fsecret" })).statusCode).toBe(404);
  });
});

describe("capabilities", () => {
  it("marks engine modes unavailable with a reason when the engine is down", async () => {
    const res = await (await build()).inject({ url: "/api/capabilities" });
    const caps = res.json();
    expect(caps.modes.find((m: { id: string }) => m.id === "fast")).toMatchObject({ available: true });
    const layout = caps.modes.find((m: { id: string }) => m.id === "layout");
    expect(layout.available).toBe(false);
    expect(layout.reason).toMatch(/not reachable/);
    expect(caps.engine.reachable).toBe(false);
  });

  it("merges engine modes and flags modes the engine omits", () => {
    const caps = mergeCapabilities("http://e", {
      modes: [{ id: "layout", available: true, runtimes: ["server"] }, { id: "fast", available: false, runtimes: [] }],
      models: [{ id: "heron", licence: "Apache-2.0", sizeMb: 160 }],
    });
    expect(caps.modes.find((m) => m.id === "fast")?.available).toBe(true);
    expect(caps.modes.find((m) => m.id === "layout")?.available).toBe(true);
    expect(caps.modes.find((m) => m.id === "docling")?.reason).toMatch(/does not offer/);
    expect(caps.models).toHaveLength(1);
  });

  it("passes engine features through and marks missing ones", () => {
    const up = mergeCapabilities("http://e", { modes: [], features: { llm: { available: false, reason: "set VLM_BASE_URL" }, trust: { available: true } } });
    expect(up.features.llm).toEqual({ available: false, reason: "set VLM_BASE_URL" });
    expect(up.features.trust.available).toBe(true);
    expect(up.features.redact.reason).toMatch(/does not offer/);
    expect(mergeCapabilities("http://e", null).features.searchable.reason).toMatch(/not reachable/);
  });
});

describe("parse", () => {
  it("runs fast mode in the pool and keeps a valid result clean", async () => {
    const { body, contentType } = multipart(TINY_PDF);
    const res = await (await build()).inject({
      method: "POST",
      url: "/api/parse?mode=fast&runtime=server",
      payload: body,
      headers: { "content-type": contentType },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().run.notes).toEqual([]);
  });

  it("attaches schema warnings instead of failing", async () => {
    const { body, contentType } = multipart(TINY_PDF);
    const a = await build({ runFast: async () => ({ ...validDoc(), schema: "wrong" }) as never });
    const res = await a.inject({ method: "POST", url: "/internal/fast", payload: body, headers: { "content-type": contentType } });
    expect(res.statusCode).toBe(200);
    expect(res.json().run.notes.join(" ")).toMatch(/Schema check/);
  });

  it("proxies other modes to the engine with the query", async () => {
    let seen = "";
    const a = await build({
      proxy: async (q) => {
        seen = q.toString();
        return validDoc("layout-heron");
      },
    });
    const { body, contentType } = multipart(TINY_PDF);
    const res = await a.inject({
      method: "POST",
      url: "/api/parse?mode=layout&runtime=server&layoutModel=pp",
      payload: body,
      headers: { "content-type": contentType },
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toContain("layoutModel=pp");
    expect(res.json().run.mode).toBe("layout-heron");
  });

  it("turns engine errors into readable JSON", async () => {
    const a = await build({ proxy: async () => Promise.reject(new HttpError(502, "Model engine not reachable")) });
    const { body, contentType } = multipart(TINY_PDF);
    const res = await a.inject({ method: "POST", url: "/api/parse?mode=ocr", payload: body, headers: { "content-type": contentType } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatch(/not reachable/);
  });

  it("rejects unknown modes, missing files and oversized uploads", async () => {
    const a = await build({}, { maxUploadBytes: 64 });
    expect((await a.inject({ method: "POST", url: "/api/parse?mode=magic" })).statusCode).toBe(400);
    const json = await a.inject({ method: "POST", url: "/api/parse?mode=fast", payload: { a: 1 } });
    expect(json.statusCode).toBe(400);
    const { body, contentType } = multipart(Buffer.alloc(500));
    const big = await a.inject({ method: "POST", url: "/api/parse?mode=fast", payload: body, headers: { "content-type": contentType } });
    expect(big.statusCode).toBe(413);
  });
});

describe("static", () => {
  it("shows a build hint when the web app is not built and 404s unknown API paths", async () => {
    const a = await build();
    const root = await a.inject({ url: "/" });
    expect(root.body).toMatch(/not built/);
    expect((await a.inject({ url: "/pdfjs/build/pdf.worker.min.mjs" })).statusCode).toBe(200);
    expect((await a.inject({ url: "/pdfjs/standard_fonts/FoxitSerif.pfb" })).statusCode).toBe(200);
    expect((await a.inject({ url: "/api/nope" })).statusCode).toBe(404);
  });
});
