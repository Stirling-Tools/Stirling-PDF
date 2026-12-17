import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

const NOT_BUILT = `<!doctype html><title>Document parsing POC</title>
<p style="font-family:sans-serif">The web app is not built yet. Run <code>npm run build -w apps/web</code>, or use <code>npm run dev</code>.</p>`;

// pdf.js root: build/ worker plus standard_fonts/ and cmaps/ for faithful rendering.
function pdfjsDir(): string | null {
  try {
    const req = createRequire(import.meta.url);
    return path.dirname(req.resolve("pdfjs-dist/package.json"));
  } catch {
    return null;
  }
}

export async function registerStatic(app: FastifyInstance, webDist: string): Promise<void> {
  const pdfjsRoot = pdfjsDir();
  if (pdfjsRoot) {
    await app.register(fastifyStatic, { root: pdfjsRoot, prefix: "/pdfjs/", decorateReply: false });
  }
  if (!existsSync(path.join(webDist, "index.html"))) {
    app.get("/", async (_req, reply) => reply.type("text/html").send(NOT_BUILT));
    return;
  }
  await app.register(fastifyStatic, { root: webDist, prefix: "/", wildcard: false });
  // Unknown non-API paths fall back to the SPA shell.
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/internal/")) {
      return reply.code(404).send({ error: "Not found" });
    }
    return reply.sendFile("index.html");
  });
}
