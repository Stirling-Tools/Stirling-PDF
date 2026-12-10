// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ShapingFont } from "@editor/services/pdfiumDocBuilder";
import {
  loadReportFonts,
  scriptFacesFor,
  shapingScriptOf,
} from "@editor/services/reportPdf/reportFonts";

const NOTO_SANS = readFileSync("public/fonts/NotoSans-Regular.ttf");

vi.mock("@editor/tools/pdfTextEditor/util/serverFonts", () => ({
  loadServerFontBytes: async (family: string) =>
    family === "Noto Sans" ? new Uint8Array(NOTO_SANS) : null,
  serverFaceFor: () => undefined,
}));

describe("scriptFacesFor", () => {
  it("loads the Tibetan face for zh-BO, whose translations are partly Tibetan", () => {
    const families = scriptFacesFor("zh-BO", "report.pdf").map((f) => f.family);

    expect(families).toEqual(
      expect.arrayContaining(["Noto Serif Tibetan", "Noto Sans SC"]),
    );
  });

  it("does not load Tibetan for other Chinese locales", () => {
    const families = scriptFacesFor("zh-CN", "report.pdf").map((f) => f.family);

    expect(families).not.toContain("Noto Serif Tibetan");
  });
});

describe("shapingScriptOf", () => {
  it("gives spaces, digits, punctuation and marks no script of their own", () => {
    for (const ch of [" ", "4", "(", "।", "́", "‍"]) {
      expect(shapingScriptOf(ch)).toBeNull();
    }
  });

  it("tells Latin and Devanagari apart", () => {
    expect(shapingScriptOf("P")).toBe("Latin");
    expect(shapingScriptOf("द")).toBe("Devanagari");
  });
});

describe("loadReportFonts shaping", () => {
  it("shapes Devanagari after Latin in one face as Devanagari", async () => {
    const { regular } = await loadReportFonts("hi-IN", "");
    const font = regular as ShapingFont;
    const glyphIds = (text: string) =>
      font.layout(text, 10, "auto").glyphs.map((glyph) => glyph.glyphId);

    const alone = glyphIds("दिखाते");
    const afterLatin = glyphIds("PDF दिखाते");

    // Noto Sans covers Latin and Devanagari, so both strings use one face; the pre-base vowel
    // sign must still come before its consonant.
    expect(afterLatin.slice(-alone.length)).toEqual(alone);
  });
});

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function embedPdfMajorVersions(): number[] {
  const manifest = JSON.parse(
    readFileSync("package.json", "utf8"),
  ) as PackageManifest;
  return Object.entries({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  })
    .filter(([name]) => name.startsWith("@embedpdf/"))
    .map(([, range]) => Number(/\d+/.exec(range)?.[0]))
    .filter((major) => Number.isFinite(major));
}

describe("report fonts on Embed PDF V3", () => {
  it("are removed once Embed PDF V3 is installed", () => {
    expect(
      Math.max(...embedPdfMajorVersions()),
      "Embed PDF V3 shapes, embeds and subsets fonts itself. Delete services/reportPdf/harfbuzz.ts, " +
        "reportFonts.ts and reportFonts.test.ts, remove harfbuzzjs from package.json and " +
        "optimizeDeps.exclude in vite.config.ts, and draw report text through V3.",
    ).toBeLessThan(3);
  });
});
