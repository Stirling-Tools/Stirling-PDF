#!/usr/bin/env node
// jlink 25 dedupes identical module legal notices with symlinks on POSIX (and
// pointer text files where symlinks are unavailable, such as Windows). Tauri's
// build-time resource copy dereferences symlinks, expanding every notice back
// into a full copy in the bundle. Replace legal-notice symlinks with the same
// pointer text jlink emits on Windows so the dedupe survives packaging.
import {
  existsSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { EOL } from "node:os";
import { dirname, join, resolve } from "node:path";

const [jreDir] = process.argv.slice(2);
if (!jreDir) {
  console.error("Usage: dedupe-jre-legal-notices.mjs <jreDir>");
  process.exit(1);
}

const legalDir = join(jreDir, "legal");
if (!existsSync(legalDir)) {
  console.error(`${jreDir} is not a JRE; build it before deduping legal notices.`);
  process.exit(1);
}

let converted = 0;

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (!entry.isSymbolicLink()) {
      continue;
    }
    const link = readlinkSync(path);
    const resolved = resolve(dirname(path), link);
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      throw new Error(`JRE legal symlink does not resolve to a file: ${path} -> ${link}`);
    }
    // The symlink's own relative target is reused verbatim, matching jlink's
    // pointer-file fallback so the notice resolves identically from this file.
    rmSync(path);
    writeFileSync(path, `Please see ${link}${EOL}`);
    converted += 1;
  }
}

walk(legalDir);
console.log(`Converted ${converted} JRE legal-notice symlink(s) to pointer files.`);
