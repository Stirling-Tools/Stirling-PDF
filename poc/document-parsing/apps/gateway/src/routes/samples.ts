import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { SampleStore } from "../samples.js";

interface IdParams {
  id: string;
}

interface ResultParams extends IdParams {
  mode: string;
}

export function registerSampleRoutes(app: FastifyInstance, store: SampleStore): void {
  app.get("/api/samples", async () => store.list());

  app.get<{ Params: IdParams }>("/api/samples/:id/pdf", async (req, reply) => {
    const file = await store.pdfPath(req.params.id);
    if (!file) return reply.code(404).send({ error: `No sample PDF called ${req.params.id}` });
    return reply.type("application/pdf").header("cache-control", "no-cache").send(createReadStream(file));
  });

  app.get<{ Params: ResultParams }>("/api/samples/:id/result/:mode", async (req, reply) => {
    const file = await store.resultPath(req.params.id, req.params.mode);
    if (!file) return reply.code(404).send({ error: "No precomputed result for that sample and mode" });
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch {
      return reply.code(500).send({ error: "The precomputed result file is not valid JSON" });
    }
  });
}
