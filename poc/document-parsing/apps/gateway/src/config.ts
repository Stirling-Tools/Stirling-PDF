import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// src/ and dist/ both sit one level under apps/gateway
const pocRoot = path.resolve(here, "..", "..", "..");

export interface GatewayConfig {
  port: number;
  host: string;
  engineUrl: string;
  samplesDir: string;
  webDist: string;
  poolSize: number;
  parseTimeoutMs: number;
  engineTimeoutMs: number;
  capabilitiesTimeoutMs: number;
  maxUploadBytes: number;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function loadConfig(): GatewayConfig {
  return {
    port: intEnv("PORT", 8600),
    host: process.env.HOST ?? "0.0.0.0",
    engineUrl: (process.env.ENGINE_URL ?? "http://engine:8601").replace(/\/+$/, ""),
    samplesDir: path.resolve(process.env.SAMPLES_DIR ?? path.join(pocRoot, "samples")),
    webDist: path.resolve(process.env.WEB_DIST ?? path.join(pocRoot, "apps", "web", "dist")),
    poolSize: intEnv("FAST_POOL_SIZE", Math.max(1, os.availableParallelism() - 1)),
    parseTimeoutMs: intEnv("PARSE_TIMEOUT_MS", 60_000),
    engineTimeoutMs: intEnv("ENGINE_TIMEOUT_MS", 600_000),
    capabilitiesTimeoutMs: intEnv("CAPABILITIES_TIMEOUT_MS", 2_500),
    maxUploadBytes: intEnv("MAX_UPLOAD_MB", 200) * 1024 * 1024,
  };
}
