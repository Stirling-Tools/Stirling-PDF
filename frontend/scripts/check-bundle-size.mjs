// Bundle-size gate for the initial load: fails when index.html's static JS
// closure outgrows budgets.json for the selected build target (web/desktop),
// warns below that, and always fails when a chunk reserved for lazy screens
// (budgets.json `forbiddenInInitial`, e.g. vendor-posthog) enters the static
// closure.
//
// Filesystem-based on purpose: it stats the referenced dist files and walks
// their static `import`/`export ... from` specifiers, so it needs no Rollup
// stats and measures raw bytes on disk (never the .gz/.br siblings, which
// only static hosts serve). Dynamic `import()` is deliberately not followed.
//
// Run: `node scripts/check-bundle-size.mjs [--target web|desktop] [--dist DIR]`
//      (check, default target web / dist/)
//      `node scripts/check-bundle-size.mjs --target desktop --dist dist-desktop --update`
//      (regenerate that target's budgets.json entry from the current dist)
// Wired into `frontend:check:all` after the web and desktop builds.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const DEFAULT_BANDS = { warnRatio: 1.02, failRatio: 1.05 };

export const BUNDLE_TARGETS = ["web", "desktop"];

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

function resolveChunkRef(ref, fromFile) {
  const clean = ref.split(/[?#]/)[0];
  if (!clean.endsWith(".js") && !clean.endsWith(".css")) return null;
  if (clean.startsWith("/"))
    return path.posix.normalize(clean).replace(/^\/+/, "");
  return path.posix.normalize(
    path.posix.join(path.posix.dirname(fromFile), clean),
  );
}

/** URL directory of index.html in the browser, from <base href> (or "/"). */
function htmlBaseDir(html) {
  const baseTag = html.match(/<base\b[^>]*>/i)?.[0];
  const href = baseTag?.match(/\bhref\s*=\s*["']([^"']*)["']/i)?.[1]?.trim();
  if (!href) return "/";
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    try {
      const pathname = new URL(href).pathname;
      return pathname.endsWith("/") ? pathname : `${pathname}/`;
    } catch {
      return "/";
    }
  }
  const clean = href.replace(/^\.\//, "").replace(/^\/+/, "");
  return `/${clean}${clean && !clean.endsWith("/") ? "/" : ""}`;
}

/** Maps a JS/CSS URL from index.html to its path relative to dist/. */
function resolveHtmlRef(ref, baseDir) {
  const clean = ref.split(/[?#]/)[0];
  if (!clean.endsWith(".js") && !clean.endsWith(".css")) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("//")) return null;
  const resolved = clean.startsWith("/")
    ? path.posix.normalize(clean)
    : path.posix.normalize(path.posix.join(baseDir, clean));
  const rel = resolved.startsWith(baseDir)
    ? resolved.slice(baseDir.length)
    : resolved.replace(/^\/+/, "");
  return rel || null;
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
  const baseDir = htmlBaseDir(html);
  const rawRefs = [
    ...[...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(
      (m) => m[1],
    ),
    ...[...html.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)].map(
      (m) => m[1],
    ),
  ];
  const resolvedHtmlRefs = rawRefs
    .map((ref) => resolveHtmlRef(ref, baseDir))
    .filter(Boolean);
  const seeds = resolvedHtmlRefs.filter((ref) => ref.endsWith(".js"));
  if (seeds.length === 0) {
    throw new Error(`no JS entry referenced from ${htmlPath}`);
  }
  const cssRefs = resolvedHtmlRefs.filter((ref) => ref.endsWith(".css"));

  const missing = [];
  const jsFiles = [];
  const seen = new Set();
  const queue = [...new Set(seeds)];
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
      const dep = resolveChunkRef(spec, file);
      // A specifier with no file behind it matched inside a string literal;
      // a real Rollup static import always has its chunk on disk. Only
      // HTML-referenced seeds count as missing (handled above).
      if (dep && fs.existsSync(path.join(distDir, dep))) queue.push(dep);
    }
  }

  const cssFiles = [];
  for (const file of new Set(cssRefs)) {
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
export function evaluate(measured, budgets, target = "web") {
  const targetBudget = budgets.budgets?.[target];
  if (!targetBudget?.initialJs || !targetBudget?.initialCss) {
    throw new Error(
      `budgets file has no "${target}" entry (expected budgets.${target}.initialJs/initialCss)`,
    );
  }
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
    initialJs: band(measured.jsBytes, targetBudget.initialJs),
    initialCss: band(measured.cssBytes, targetBudget.initialCss),
    forbiddenHits,
  };
}

const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB (${bytes} B)`;

function printReport(measured, budgets, verdict, target, distDir) {
  const targetBudget = budgets.budgets[target];
  const lines = [
    `bundle gate: initial load from ${path.join(distDir, "index.html")} (raw bytes, target ${target})`,
    `  initial JS : ${kib(measured.jsBytes)}  warn>${targetBudget.initialJs.warnBytes} fail>${targetBudget.initialJs.failBytes}  [${verdict.initialJs}]`,
    `  initial CSS: ${kib(measured.cssBytes)}  warn>${targetBudget.initialCss.warnBytes} fail>${targetBudget.initialCss.failBytes}  [${verdict.initialCss}]`,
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

export function updateBudgets(distDir, budgetsPath, target = "web") {
  if (!BUNDLE_TARGETS.includes(target)) {
    throw new Error(
      `unknown target "${target}" (expected ${BUNDLE_TARGETS.join("|")})`,
    );
  }
  const measured = measureInitial(distDir);
  if (measured.missing.length) {
    throw new Error(
      `refusing to write ${target} budgets: referenced files missing from disk: ${measured.missing.join(", ")}`,
    );
  }
  const existing = loadBudgets(budgetsPath);
  const bands = existing?.bands ?? DEFAULT_BANDS;
  const bandFor = (bytes) => ({
    warnBytes: Math.ceil(bytes * bands.warnRatio),
    failBytes: Math.ceil(bytes * bands.failRatio),
  });
  const budgets = {
    comment:
      "Initial-load budgets (raw bytes in dist, .gz/.br excluded) per build target: web (`vite build`, dist/) and desktop (`vite build --mode desktop`, dist-desktop/). " +
      "warn = measured x bands.warnRatio, fail = measured x bands.failRatio at generation time. " +
      "Regenerate after an intentional change with: node scripts/check-bundle-size.mjs --target <web|desktop> [--dist DIR] --update  (then review the diff). " +
      "forbiddenInInitial chunks must never enter the static entry closure; chunk matching is by exact chunk name, so vendor-embedpdf does not match vendor-embedpdf-core.",
    bands,
    budgets: {
      ...(existing?.budgets ?? {}),
      [target]: {
        initialJs: bandFor(measured.jsBytes),
        initialCss: bandFor(measured.cssBytes),
      },
    },
    forbiddenInInitial: existing?.forbiddenInInitial ?? SEED_FORBIDDEN,
    measuredAtGeneration: {
      ...(existing?.measuredAtGeneration ?? {}),
      [target]: {
        initialJsBytes: measured.jsBytes,
        initialCssBytes: measured.cssBytes,
      },
    },
  };
  fs.writeFileSync(budgetsPath, JSON.stringify(budgets, null, 2) + "\n");
  console.log(
    `budgets.json regenerated (${target}) from ${distDir}: initialJs=${measured.jsBytes} B, initialCss=${measured.cssBytes} B ` +
      `(warn x${bands.warnRatio}, fail x${bands.failRatio})`,
  );
}

function main(argv) {
  let distDir = path.join(ROOT, "dist");
  let budgetsPath = path.join(HERE, "budgets.json");
  let target = "web";
  let update = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--update") update = true;
    else if (argv[i] === "--target") {
      const value = argv[++i];
      if (!BUNDLE_TARGETS.includes(value)) {
        console.error(
          `unknown target: ${value} (expected ${BUNDLE_TARGETS.join("|")})`,
        );
        return 2;
      }
      target = value;
    } else if (argv[i] === "--dist") {
      const value = argv[++i];
      if (!value) {
        console.error("--dist requires a directory");
        return 2;
      }
      distDir = path.resolve(value);
    } else if (argv[i] === "--budgets") {
      const value = argv[++i];
      if (!value) {
        console.error("--budgets requires a file");
        return 2;
      }
      budgetsPath = path.resolve(value);
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log(
        "usage: node scripts/check-bundle-size.mjs [--target web|desktop] [--dist DIR] [--budgets FILE] [--update]",
      );
      return 0;
    } else {
      console.error(`unknown argument: ${argv[i]}`);
      return 2;
    }
  }

  if (update) {
    try {
      updateBudgets(distDir, budgetsPath, target);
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
  let verdict;
  try {
    verdict = evaluate(measured, budgets, target);
  } catch (err) {
    console.error(`bundle gate: FAIL - ${err.message}`);
    return 1;
  }
  console.log(printReport(measured, budgets, verdict, target, distDir));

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
