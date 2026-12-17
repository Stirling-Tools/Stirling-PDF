import type { FastifyInstance, FastifyRequest } from "fastify";
import { HttpError } from "../httpError.js";

// Engine feature endpoints the web app may call; anything else is refused before it reaches the engine.
export const FEATURE_OPS = ["searchable", "redact", "fill", "trust", "extract-llm"] as const;

export type FeatureProxy = (op: string, query: URLSearchParams, req: FastifyRequest) => Promise<unknown>;

function queryOf(req: FastifyRequest): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query as Record<string, unknown>)) {
    if (typeof v === "string") q.set(k, v);
  }
  return q;
}

export function registerFeatureRoutes(app: FastifyInstance, proxy: FeatureProxy): void {
  app.post<{ Params: { op: string } }>("/api/feature/:op", async (req) => {
    const { op } = req.params;
    if (!(FEATURE_OPS as readonly string[]).includes(op)) throw new HttpError(404, `Unknown feature '${op}'`);
    return proxy(op, queryOf(req), req);
  });
}
