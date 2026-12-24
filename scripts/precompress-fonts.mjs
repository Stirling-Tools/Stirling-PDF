#!/usr/bin/env node
// Writes quality-11 brotli sidecars for the backend's bundled fonts into the
// generated resources tree. Spring's EncodedResourceResolver serves the .br
// sibling to clients that accept it and the raw TTF otherwise.
import { constants, brotliCompress } from "node:zlib";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const brotli = promisify(brotliCompress);
const [sourceDir, outputRoot] = process.argv.slice(2);
if (!sourceDir || !outputRoot) {
  console.error("usage: precompress-fonts.mjs <font-source-dir> <output-resources-root>");
  process.exit(2);
}

// Let libuv keep all CPU cores busy; the 6 MB CJK face dominates the build.
process.env.UV_THREADPOOL_SIZE ??= "8";

const outDir = path.join(outputRoot, "static", "fonts");
await fs.mkdir(outDir, { recursive: true });
const files = (await fs.readdir(sourceDir))
  .filter((name) => name.endsWith(".ttf"))
  .sort();

let totalRaw = 0;
let totalBrotli = 0;
let written = 0;
const concurrency = 8;
for (let i = 0; i < files.length; i += concurrency) {
  await Promise.all(
    files.slice(i, i + concurrency).map(async (name) => {
      const bytes = await fs.readFile(path.join(sourceDir, name));
      const compressed = await brotli(bytes, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: 11,
          [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      });
      totalRaw += bytes.length;
      // Do not ship a sidecar that does not meaningfully shrink the source.
      if (compressed.length < bytes.length * 0.98) {
        await fs.writeFile(path.join(outDir, `${name}.br`), compressed);
        totalBrotli += compressed.length;
        written += 1;
      }
    }),
  );
}

console.log(
  `Precompressed ${written}/${files.length} fonts: ${totalRaw} -> ${totalBrotli} bytes`,
);
