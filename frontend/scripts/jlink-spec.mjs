#!/usr/bin/env node
// Records the jlink configuration that built runtime/jre and checks it before
// the runtime task short-circuits. The release file lists modules but not
// locales or the exclude patterns, so a stale JRE can otherwise pass when
// JLINK_MODULES/JLINK_LOCALES change.
import { readFileSync, writeFileSync } from "node:fs";

const [command, specPath, java, modules, locales] = process.argv.slice(2);

if (!command || !specPath || !java || !modules || !locales) {
  console.error(
    "Usage: jlink-spec.mjs <write|check> <specPath> <java> <modules> <locales>",
  );
  process.exit(2);
}

const expected = { java: String(java), modules, locales };

if (command === "write") {
  writeFileSync(specPath, JSON.stringify(expected) + "\n");
  process.exit(0);
}

if (command !== "check") {
  console.error(`Unknown jlink-spec command: ${command}`);
  process.exit(2);
}

try {
  const actual = JSON.parse(readFileSync(specPath, "utf8"));
  for (const key of ["java", "modules", "locales"]) {
    if (actual[key] !== expected[key]) {
      console.error(
        `Stale runtime/jre: ${key} stamp does not match this build; run 'task desktop:jlink:clean'.`,
      );
      process.exit(1);
    }
  }
  process.exit(0);
} catch (err) {
  if (err?.code === "ENOENT" || err instanceof SyntaxError) {
    console.error(
      `Stale runtime/jre: missing or unreadable ${specPath}; run 'task desktop:jlink:clean'.`,
    );
    process.exit(1);
  }
  throw err;
}
