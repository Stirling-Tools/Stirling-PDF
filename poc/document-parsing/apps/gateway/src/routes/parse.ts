import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { annotateResult } from "../annotate.js";
import { HttpError } from "../httpError.js";
import type { StirlingDocument, ValidationResult } from "../types.js";
import { ALL_MODES } from "../capabilities.js";

export interface ParseDeps {
  runFast: (data: Uint8Array) => Promise<StirlingDocument>;
  proxy: (query: URLSearchParams, req: FastifyRequest) => Promise<unknown>;
  validate: (doc: unknown) => ValidationResult;
  maxUploadBytes: number;
}

async function readUpload(req: FastifyRequest, maxBytes: number): Promise<Uint8Array> {
  if (!req.isMultipart()) throw new HttpError(400, "Send the PDF as multipart form field 'file'");
  const part = await req.file({ limits: { fileSize: maxBytes, files: 1 } });
  if (!part) throw new HttpError(400, "No file in the upload");
  return new Uint8Array(await part.toBuffer());
}

async function runFast(req: FastifyRequest, deps: ParseDeps): Promise<StirlingDocument> {
  const data = await readUpload(req, deps.maxUploadBytes);
  const started = performance.now();
  const doc = await deps.runFast(data);
  const result = annotateResult(doc, deps.validate, { mode: "fast", runtime: "server" });
  result.run!.totalMs ??= Math.round(performance.now() - started);
  return result;
}

function queryOf(req: FastifyRequest): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query as Record<string, unknown>)) {
    if (typeof v === "string") q.set(k, v);
  }
  return q;
}

export function registerParseRoutes(app: FastifyInstance, deps: ParseDeps): void {
  app.post("/api/parse", async (req: FastifyRequest, reply: FastifyReply) => {
    const query = queryOf(req);
    const mode = query.get("mode") ?? "fast";
    if (!(ALL_MODES as readonly string[]).includes(mode)) throw new HttpError(400, `Unknown mode '${mode}'`);
    if (mode === "fast") return reply.send(await runFast(req, deps));
    query.set("mode", mode);
    const raw = await deps.proxy(query, req);
    return reply.send(annotateResult(raw, deps.validate, { mode, runtime: "server" }));
  });

  app.post("/internal/fast", async (req: FastifyRequest) => runFast(req, deps));
}
