import fastifyMultipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { loadCapabilities, type Capabilities } from "./capabilities.js";
import type { GatewayConfig } from "./config.js";
import { proxyParse } from "./engineProxy.js";
import { errorBody } from "./httpError.js";
import { registerFeatureRoutes, type FeatureProxy } from "./routes/feature.js";
import { registerParseRoutes, type ParseDeps } from "./routes/parse.js";
import { registerSampleRoutes } from "./routes/samples.js";
import { registerStatic } from "./routes/static.js";
import { SampleStore } from "./samples.js";

export interface AppDeps {
  config: GatewayConfig;
  runFast: ParseDeps["runFast"];
  validate: ParseDeps["validate"];
  capabilities?: () => Promise<Capabilities>;
  proxy?: ParseDeps["proxy"];
  featureProxy?: FeatureProxy;
  logger?: boolean;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: config.maxUploadBytes });
  await app.register(fastifyMultipart, { limits: { fileSize: config.maxUploadBytes, files: 1 } });

  app.setErrorHandler((err, _req, reply) => {
    const { status, body } = errorBody(err);
    if (status >= 500) app.log.error(err);
    return reply.code(status).send(body);
  });

  const capabilities = deps.capabilities ?? (() => loadCapabilities(config.engineUrl, config.capabilitiesTimeoutMs));
  app.get("/api/capabilities", async () => capabilities());
  app.get("/api/health", async () => ({ ok: true }));

  registerSampleRoutes(app, new SampleStore(config.samplesDir));
  registerParseRoutes(app, {
    runFast: deps.runFast,
    validate: deps.validate,
    maxUploadBytes: config.maxUploadBytes,
    proxy:
      deps.proxy ??
      ((query, req) =>
        proxyParse({
          engineUrl: config.engineUrl,
          query,
          body: req.raw,
          contentType: req.headers["content-type"] ?? "application/octet-stream",
          maxBytes: config.maxUploadBytes,
          timeoutMs: config.engineTimeoutMs,
        })),
  });
  // JSON bodies were parsed by Fastify already, so they are re-sent as a string; multipart streams through.
  registerFeatureRoutes(
    app,
    deps.featureProxy ??
      ((op, query, req) =>
        proxyParse({
          engineUrl: config.engineUrl,
          path: `/feature/${op}`,
          query,
          body: req.isMultipart() ? req.raw : JSON.stringify(req.body ?? {}),
          contentType: req.headers["content-type"] ?? "application/json",
          maxBytes: config.maxUploadBytes,
          timeoutMs: config.engineTimeoutMs,
        })),
  );
  await registerStatic(app, config.webDist);
  return app;
}
