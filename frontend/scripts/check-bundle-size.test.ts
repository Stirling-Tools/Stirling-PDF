// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// oxlint-disable-next-line no-restricted-imports -- scripts have no alias for this local helper
import {
  chunkNameOf,
  evaluate,
  measureInitial,
  parseStaticImports,
  type BundleBudgets,
} from "./check-bundle-size.mjs";

const dirs: string[] = [];

function makeDist(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "bundle-gate-"));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("check-bundle-size", () => {
  it("strips Vite's 8-char hash suffix from chunk names", () => {
    expect(chunkNameOf("/dist/assets/vendor-charts-AbCd1234.js")).toBe(
      "vendor-charts",
    );
    expect(chunkNameOf("assets/vendor-embedpdf-core-12345678.js")).toBe(
      "vendor-embedpdf-core",
    );
    expect(chunkNameOf("assets/index.js")).toBe("index");
  });

  it("finds minified static imports and re-exports but ignores dynamic imports", () => {
    const code =
      'import{a}from"./entry-12345678.js";export*from"./reexport-12345678.js";' +
      'const m=()=>import("./lazy-12345678.js");import "./side-effect-12345678.js";' +
      'const s="import(\\"./string-12345678.js\\")";';
    const specs = parseStaticImports(code);
    expect(specs).toContain("./entry-12345678.js");
    expect(specs).toContain("./reexport-12345678.js");
    expect(specs).toContain("./side-effect-12345678.js");
    expect(specs).not.toContain("./lazy-12345678.js");
    expect(specs).not.toContain("./string-12345678.js");
  });

  it("walks the static import closure from index.html without following lazy chunks", () => {
    const dist = makeDist({
      "index.html":
        '<script type="module" src="/assets/index-12345678.js"></script>' +
        '<link rel="modulepreload" href="/assets/vendor-ui-12345678.js">' +
        '<link rel="stylesheet" href="/assets/index-87654321.css">',
      "assets/index-12345678.js":
        'import{r}from"./vendor-ui-12345678.js";import("./vendor-charts-12345678.js");',
      "assets/vendor-ui-12345678.js": 'import{x}from"./shared-12345678.js";',
      "assets/shared-12345678.js": "export const x=1;",
      "assets/vendor-charts-12345678.js": "export const chart=()=>1;",
      "assets/index-87654321.css": "body{}",
    });

    const measured = measureInitial(dist);
    const files = measured.jsFiles.map((f) => f.file).sort();
    expect(files).toEqual([
      "assets/index-12345678.js",
      "assets/shared-12345678.js",
      "assets/vendor-ui-12345678.js",
    ]);
    expect(measured.jsBytes).toBeGreaterThan(0);
    expect(measured.cssFiles.map((f) => f.file)).toEqual([
      "assets/index-87654321.css",
    ]);
    expect(measured.missing).toEqual([]);
  });

  it("reports HTML-referenced files missing from disk", () => {
    const dist = makeDist({
      "index.html":
        '<script type="module" src="/assets/index-missing1.js"></script>',
    });
    const measured = measureInitial(dist);
    expect(measured.missing).toEqual(["assets/index-missing1.js"]);
  });

  it("flags a forbidden lazy chunk that enters the static closure", () => {
    const dist = makeDist({
      "index.html":
        '<script type="module" src="/assets/index-12345678.js"></script>',
      "assets/index-12345678.js": 'import{x}from"./vendor-charts-12345678.js";',
      "assets/vendor-charts-12345678.js": "export const x=1;",
    });
    const measured = measureInitial(dist);
    const budgets: BundleBudgets = {
      budgets: {
        initialJs: { warnBytes: 100000, failBytes: 200000 },
        initialCss: { warnBytes: 100000, failBytes: 200000 },
      },
      forbiddenInInitial: [
        {
          chunk: "vendor-charts",
          package: "recharts",
          reason: "tool screens only",
        },
      ],
    };

    const verdict = evaluate(measured, budgets);
    expect(verdict.initialJs).toBe("pass");
    expect(verdict.forbiddenHits).toHaveLength(1);
    expect(verdict.forbiddenHits[0].chunk).toBe("vendor-charts");
    expect(verdict.forbiddenHits[0].reason).toBe("tool screens only");
  });

  it("matches forbidden chunk names exactly so vendor-embedpdf-core stays allowed", () => {
    const measured = {
      jsFiles: [
        { file: "assets/index-12345678.js", bytes: 10 },
        { file: "assets/vendor-embedpdf-core-12345678.js", bytes: 10 },
      ],
      cssFiles: [],
      missing: [],
      jsBytes: 20,
      cssBytes: 0,
    };
    const budgets: BundleBudgets = {
      budgets: {
        initialJs: { warnBytes: 100, failBytes: 200 },
        initialCss: { warnBytes: 100, failBytes: 200 },
      },
      forbiddenInInitial: [
        { chunk: "vendor-embedpdf", package: "@embedpdf", reason: "lazy" },
      ],
    };
    expect(evaluate(measured, budgets).forbiddenHits).toEqual([]);
  });

  it("applies warn and fail bands on initial JS and CSS bytes", () => {
    const measured = {
      jsFiles: [],
      cssFiles: [],
      missing: [],
      jsBytes: 150,
      cssBytes: 201,
    };
    const budgets: BundleBudgets = {
      budgets: {
        initialJs: { warnBytes: 100, failBytes: 200 },
        initialCss: { warnBytes: 100, failBytes: 200 },
      },
    };
    const verdict = evaluate(measured, budgets);
    expect(verdict.initialJs).toBe("WARN");
    expect(verdict.initialCss).toBe("FAIL");
  });
});
