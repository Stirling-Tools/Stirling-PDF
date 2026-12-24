// Exit 0 only when the existing jlink image carries every required module.
// Used as jlink:runtime's Task `status:` probe: a stale image missing a newly
// added module must rebuild instead of being reused forever. Quiet by design
// — the failure remedy (rebuild) is what happens next, not advice.
import { readFileSync } from "node:fs";

const releasePath = process.argv[2] ?? "runtime/jre/release";
const required = (process.env.JLINK_MODULES ?? "")
  .split(",")
  .map((module) => module.trim())
  .filter(Boolean);

let raw;
try {
  raw = readFileSync(releasePath, "utf8");
} catch {
  process.exit(1);
}

const present = new Set(
  (raw.match(/MODULES="([^"]+)"/)?.[1] ?? "").split(/\s+/).filter(Boolean),
);
process.exit(required.every((module) => present.has(module)) ? 0 : 1);
