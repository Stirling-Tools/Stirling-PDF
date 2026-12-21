// @vitest-environment node
// Marked for deletion with reportFonts.ts once the app is on Embed PDF V3.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ShapingFont } from "@editor/services/pdfiumDocBuilder";
import {
  loadReportFonts,
  scriptFacesFor,
  shapingScriptOf,
} from "@editor/services/reportPdf/reportFonts";

const NOTO_SANS = readFileSync(
  path.join(
    import.meta.dirname,
    "../../../../../../app/core/src/main/resources/static/fonts/NotoSans-Regular.ttf",
  ),
);

vi.mock("@editor/tools/pdfTextEditor/util/serverFonts", () => ({
  loadServerFontBytes: async (family: string) =>
    family === "Noto Sans" ? new Uint8Array(NOTO_SANS) : null,
  serverFaceFor: () => undefined,
}));

describe("scriptFacesFor", () => {
  it("loads the Tibetan face for zh-BO, whose translations are partly Tibetan", () => {
    const families = scriptFacesFor("zh-BO", "report.pdf").map((f) => f.family);

    expect(families).toEqual(
      expect.arrayContaining([
        "Noto Serif Tibetan",
        "Droid Sans Fallback Full",
      ]),
    );
  });

  it("does not load Tibetan for other Chinese locales", () => {
    const families = scriptFacesFor("zh-CN", "report.pdf").map((f) => f.family);

    expect(families).not.toContain("Noto Serif Tibetan");
  });

  it("loads Droid for CJK punctuation and symbols Noto Sans lacks", () => {
    for (const text of ["A → B", "Status: 完了。", "Note ① ✓ ★"]) {
      const families = scriptFacesFor("en-US", text).map((f) => f.family);
      expect(families, text).toContain("Droid Sans Fallback Full");
    }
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
