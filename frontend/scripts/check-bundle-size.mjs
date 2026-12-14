// Bundle-size gate for the initial load: fails when dist/index.html's static
// JS closure outgrows budgets.json, warns below that, and always fails when a
// chunk reserved for lazy screens (budgets.json `forbiddenInInitial`, e.g.
// vendor-posthog) enters the static closure.
//
// Filesystem-based on purpose: it stats the referenced dist files and walks
// their static `import`/`export ... from` specifiers, so it needs no Rollup
// stats and measures raw bytes on disk (never the .gz/.br siblings, which
// only static hosts serve). Dynamic `import()` is deliberately not followed.
//
// Run: `node scripts/check-bundle-size.mjs`          (check, default)
//      `node scripts/check-bundle-size.mjs --update` (regenerate budgets.json
//                                                     from the current dist)
// Wired into `frontend:check:all` immediately after `build`, so it always
// measures the default (proprietary) build that task produces.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const DEFAULT_BANDS = { warnRatio: 1.02, failRatio: 1.05 };

// Seeded only when budgets.json is absent; afterwards the committed file is
// the source of truth and --update preserves its forbidden list verbatim.
const SEED_FORBIDDEN = [
  {
    chunk: "vendor-posthog",
    package: "posthog-js, @posthog/*",
    reason:
      "analytics-only; loaded by dynamic import() in usePosthogTracking (~230 KB)",
  },
  {
    chunk: "vendor-pdfjs",
    package: "pdfjs-dist",
    reason: "only the lazily opened viewer needs pdf.js",
  },
  {
    chunk: "vendor-embedpdf",
    package: "@embedpdf/* (engine and plugins)",
    reason:
      "only the lazily opened viewer needs the engine; startup uses vendor-embedpdf-core enums (chunk-name equality, so vendor-embedpdf-core does not match)",
  },
  {
    chunk: "vendor-pdfium",
    package: "@embedpdf/pdfium",
    reason:
      "pdfium glue loaded on the viewer/WASM warm-up path, not the static entry graph",
  },
  {
    chunk: "vendor-markdown",
    package: "react-markdown + remark/micromark closure",
    reason: "only needed when a disclaimer, document or chat message renders",
  },
  {
    chunk: "vendor-charts",
    package: "recharts, d3/*",
    reason: "tool screens only",
  },
  {
    chunk: "vendor-pdflib",
    package: "@cantoo/pdf-lib, pdf-lib",
    reason: "tool screens only",
  },
  {
    chunk: "vendor-zip",
    package: "jszip, pako",
    reason: "download/tool paths only",
  },
  {
    chunk: "vendor-supabase",
    package: "@supabase/*",
    reason: "auth flows only; not in today's static entry graph",
  },
];

/** Chunk name with Vite's trailing `-<hash>` segment removed. */
export function chunkNameOf(file) {
  const base = path.basename(file).replace(/\.(js|css)$/, "");
  const dash = base.lastIndexOf("-");
  const tail = dash > 0 ? base.slice(dash + 1) : "";
  return /^[A-Za-z0-9_-]{8}$/.test(tail) ? base.slice(0, dash) : base;
}

/**
 * Relative specifiers of static imports/re-exports in a built chunk.
 * Dynamic `import()` never matches: the side-effect branch requires a quote
 * right after `import`, and the `from` branch requires whitespace + `from`.
 */
export function parseStaticImports(code) {
  const specs = [];
  // No \s+ after the keyword: minified chunks read `import{x}from"./a.js"`.
  // The (?!\s*\() guard plus requiring a quote (optionally after `from`)
  // keeps dynamic import("./lazy.js") out.
  const re =
    /(?<![\w$])(?:import|export)(?!\s*\()\s*(?:[^;"'`]*?\bfrom\s*)?["'](\.[^"']+)["']/g;
  for (const m of code.matchAll(re)) {
    if (!specs.includes(m[1])) specs.push(m[1]);
  }
  return specs;
}

function resolveRef(ref, fromFile) {
  const clean = ref.split(/[?#]/)[0].replace(/^\.?\//, "");
  if (!clean.endsWith(".js") && !clean.endsWith(".css")) return null;
  if (clean.startsWith("assets/") || fromFile === null) return clean;
  const dir = path.posix.dirname(fromFile);
  return path.posix.normalize(path.posix.join(dir, clean));
}

/**
 * Measures the initial load from dist/index.html: entry <script>s plus
 * modulepreloads, closed over static imports, and linked stylesheets.
 * Files the HTML references but the disk lacks are reported, not hidden.
 */
export function measureInitial(distDir) {
  const htmlPath = path.join(distDir, "index.html");
  if (!fs.existsSync(htmlPath)) {
    throw new Error(
      `no ${htmlPath} - run the frontend build first (the gate measures dist/)`,
    );
  }
  const html = fs.readFileSync(htmlPath, "utf8");
  const seeds = [
    ...html.matchAll(/<script[^>]+src="([^"]+\.js)"/g),
    ...html.matchAll(/<link[^>]+href="([^"]+\.js)"/g),
  ].map((m) => resolveRef(m[1], null));
  const cssRefs = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map(
    (m) => resolveRef(m[1], null),
  );

  const missing = [];
  const jsFiles = [];
  const seen = new Set();
  const queue = seeds.filter(Boolean);
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const abs = path.join(distDir, file);
    if (!fs.existsSync(abs)) {
      missing.push(file);
      continue;
    }
    jsFiles.push({ file, bytes: fs.statSync(abs).size });
    for (const spec of parseStaticImports(fs.readFileSync(abs, "utf8"))) {
      const dep = resolveRef(spec, file);
      // A specifier with no file behind it matched inside a string literal;
      // a real Rollup static import always has its chunk on disk. Only
      // HTML-referenced seeds count as missing (handled above).
      if (dep && fs.existsSync(path.join(distDir, dep))) queue.push(dep);
    }
  }

  const cssFiles = [];
  for (const file of new Set(cssRefs.filter(Boolean))) {
    const abs = path.join(distDir, file);
    if (!fs.existsSync(abs)) missing.push(file);
    else cssFiles.push({ file, bytes: fs.statSync(abs).size });
  }

  return {
    jsFiles,
    cssFiles,
    missing,
    jsBytes: jsFiles.reduce((sum, f) => sum + f.bytes, 0),
    cssBytes: cssFiles.reduce((sum, f) => sum + f.bytes, 0),
  };
}

/** Bands + forbidden-chunk verdicts for one measurement against budgets. */
export function evaluate(measured, budgets) {
  const band = (actual, budget) => {
    if (actual > budget.failBytes) return "FAIL";
    if (actual > budget.warnBytes) return "WARN";
    return "pass";
  };
  const forbiddenNames = new Map(
    (budgets.forbiddenInInitial ?? []).map((f) => [f.chunk, f]),
  );
  const forbiddenHits = measured.jsFiles
    .filter((f) => forbiddenNames.has(chunkNameOf(f.file)))
    .map((f) => ({ ...f, ...forbiddenNames.get(chunkNameOf(f.file)) }));
  return {
    initialJs: band(measured.jsBytes, budgets.budgets.initialJs),
    initialCss: band(measured.cssBytes, budgets.budgets.initialCss),
    forbiddenHits,
  };
}

const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB (${bytes} B)`;

function printReport(measured, budgets, verdict) {
  const lines = [
    "bundle gate: initial load from dist/index.html (raw bytes)",
    `  initial JS : ${kib(measured.jsBytes)}  warn>${budgets.budgets.initialJs.warnBytes} fail>${budgets.budgets.initialJs.failBytes}  [${verdict.initialJs}]`,
    `  initial CSS: ${kib(measured.cssBytes)}  warn>${budgets.budgets.initialCss.warnBytes} fail>${budgets.budgets.initialCss.failBytes}  [${verdict.initialCss}]`,
  ];
  for (const f of measured.jsFiles)
    lines.push(`    ${String(f.bytes).padStart(9)}  ${f.file}`);
  for (const hit of verdict.forbiddenHits)
    lines.push(
      `  FORBIDDEN in initial closure: ${hit.file} (${kib(hit.bytes)}) - chunk "${hit.chunk}" (${hit.package}): ${hit.reason}. ` +
        `Load it lazily (dynamic import() / lazy route) instead of a static import.`,
    );
  if (measured.missing.length)
    lines.push(
      `  MISSING on disk (referenced by index.html/imports): ${measured.missing.join(", ")}`,
    );
  return lines.join("\n");
}

function loadBudgets(budgetsPath) {
  if (!fs.existsSync(budgetsPath)) return null;
  return JSON.parse(fs.readFileSync(budgetsPath, "utf8"));
}

function updateBudgets(distDir, budgetsPath) {
  const measured = measureInitial(distDir);
  const existing = loadBudgets(budgetsPath);
  const bands = existing?.bands ?? DEFAULT_BANDS;
  const bandFor = (bytes) => ({
    warnBytes: Math.ceil(bytes * bands.warnRatio),
    failBytes: Math.ceil(bytes * bands.failRatio),
  });
  const budgets = {
    comment:
      "Initial-load budgets (raw bytes in dist, .gz/.br excluded) for the default `vite build` that frontend:check:all runs. " +
      "warn = measured x bands.warnRatio, fail = measured x bands.failRatio at generation time. " +
      "Regenerate after an intentional change with: node scripts/check-bundle-size.mjs --update  (then review the diff). " +
      "forbiddenInInitial chunks must never enter the static entry closure; chunk matching is by exact chunk name, so vendor-embedpdf does not match vendor-embedpdf-core.",
    bands,
    budgets: {
      initialJs: bandFor(measured.jsBytes),
      initialCss: bandFor(measured.cssBytes),
    },
    forbiddenInInitial: existing?.forbiddenInInitial ?? SEED_FORBIDDEN,
    measuredAtGeneration: {
      initialJsBytes: measured.jsBytes,
      initialCssBytes: measured.cssBytes,
    },
  };
  fs.writeFileSync(budgetsPath, JSON.stringify(budgets, null, 2) + "\n");
  console.log(
    `budgets.json regenerated from ${distDir}: initialJs=${measured.jsBytes} B, initialCss=${measured.cssBytes} B ` +
      `(warn x${bands.warnRatio}, fail x${bands.failRatio})`,
  );
}

function main(argv) {
  let distDir = path.join(ROOT, "dist");
  let budgetsPath = path.join(HERE, "budgets.json");
  let update = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--update") update = true;
    else if (argv[i] === "--dist") distDir = path.resolve(argv[++i]);
    else if (argv[i] === "--budgets") budgetsPath = path.resolve(argv[++i]);
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(
        "usage: node scripts/check-bundle-size.mjs [--dist DIR] [--budgets FILE] [--update]",
      );
      return 0;
    } else {
      console.error(`unknown argument: ${argv[i]}`);
      return 2;
    }
  }

  if (update) {
    try {
      updateBudgets(distDir, budgetsPath);
    } catch (err) {
      console.error(`bundle gate: FAIL - ${err.message}`);
      return 1;
    }
    return 0;
  }

  const budgets = loadBudgets(budgetsPath);
  if (!budgets) {
    console.error(
      `no budgets file at ${budgetsPath} - create one with: node scripts/check-bundle-size.mjs --update`,
    );
    return 1;
  }
  let measured;
  try {
    measured = measureInitial(distDir);
  } catch (err) {
    console.error(`bundle gate: FAIL - ${err.message}`);
    return 1;
  }
  const verdict = evaluate(measured, budgets);
  console.log(printReport(measured, budgets, verdict));

  const failed =
    verdict.initialJs === "FAIL" ||
    verdict.initialCss === "FAIL" ||
    verdict.forbiddenHits.length > 0 ||
    measured.missing.length > 0;
  if (verdict.forbiddenHits.length) {
    console.error(
      `bundle gate: FAIL - ${verdict.forbiddenHits.length} forbidden lazy chunk(s) in the initial closure`,
    );
  } else if (failed) {
    console.error(
      "bundle gate: FAIL - initial load exceeds its fail budget (largest closure chunks listed above)",
    );
  } else if (verdict.initialJs === "WARN" || verdict.initialCss === "WARN") {
    console.warn(
      "bundle gate: WARN - initial load is within fail budget but above warn; intentional growth needs --update + review",
    );
  } else {
    console.log("bundle gate: pass");
  }
  return failed ? 1 : 0;
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exit(main(process.argv.slice(2)));
