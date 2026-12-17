// Dev: Vite on :5173 (proxies /api to the gateway) plus the gateway on :8600 with reload.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gatewayDir = path.resolve(here, "..");
const webDir = path.resolve(gatewayDir, "..", "web");

function binOf(pkg, fromDir, binName) {
  const req = createRequire(path.join(fromDir, "package.json"));
  const pkgJson = req.resolve(`${pkg}/package.json`);
  const bin = req(pkgJson).bin;
  return path.join(path.dirname(pkgJson), typeof bin === "string" ? bin : bin[binName]);
}

// The parser's dist is gitignored; build it once on a fresh clone.
const parserDir = path.resolve(gatewayDir, "..", "..", "packages", "fast-parser");
if (!existsSync(path.join(parserDir, "dist", "index.js"))) {
  console.log("Building packages/fast-parser first...");
  const built = spawnSync("npm", ["run", "build"], { cwd: parserDir, stdio: "inherit", shell: true });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const env = { ...process.env, ENGINE_URL: process.env.ENGINE_URL ?? "http://localhost:8601" };
const children = [
  spawn(process.execPath, [binOf("tsx", gatewayDir, "tsx"), "watch", "src/server.ts"], { cwd: gatewayDir, env, stdio: "inherit" }),
  spawn(process.execPath, [binOf("vite", webDir, "vite")], { cwd: webDir, env, stdio: "inherit" }),
];

function stopAll(code) {
  children.forEach((c) => c.exitCode === null && c.kill());
  process.exit(code ?? 0);
}
children.forEach((c) => c.on("exit", (code) => stopAll(code)));
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
console.log("Open http://localhost:5173 (gateway API on http://localhost:8600)");
