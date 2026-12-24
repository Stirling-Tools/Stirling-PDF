import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import { getCachedFontGlyphMap } from "@editor/tools/pdfTextEditor/charcode/CmapResolver";
import {
  documentFontHandle,
  familyOf,
  isBase14FontId,
  isDeviceFontId,
  stripSubsetTag,
} from "@editor/tools/pdfTextEditor/util/fontFamily";
import { deviceFontCoverage } from "@editor/tools/pdfTextEditor/util/deviceFontEmbed";

// Editability status of a font as the PDF text editor can determine it purely
// client-side (from PDFium), without the backend JSON font model.
export type FontStatus = "standard" | "embedded" | "subset";

// Whether the font has real glyphs for the basic alphanumerics (a-z A-Z 0-9).
export interface GlyphCoverage {
  known: boolean;
  missing: string[];
}

export interface PageFont {
  /** Stable de-dupe key (display name + status). */
  key: string;
  /** Display family name with any subset tag stripped. */
  name: string;
  status: FontStatus;
  /** 1-based page numbers this font appears on (across loaded pages). */
  pages: number[];
  /** Basic-alphanumeric glyph coverage (from the loader-primed cmap cache). */
  coverage: GlyphCoverage;
}

/** Code points for a-z, A-Z, 0-9 - the "can I type a letter/number?" probe. */
const ALNUM_CODEPOINTS: readonly number[] = (() => {
  const out: number[] = [];
  for (let c = 0x30; c <= 0x39; c++) out.push(c); // 0-9
  for (let c = 0x41; c <= 0x5a; c++) out.push(c); // A-Z
  for (let c = 0x61; c <= 0x7a; c++) out.push(c); // a-z
  return out;
})();

/** The same probe as a string, for checks that take text rather than code points. */
export const ALNUM_LETTERS = String.fromCodePoint(...ALNUM_CODEPOINTS);

/** Pure: which of a-z A-Z 0-9 are absent from a Unicode→glyphId cmap. */
export function missingAlnumFromCmap(cmap: {
  has(codePoint: number): boolean;
}): string[] {
  const out: string[] = [];
  for (const cp of ALNUM_CODEPOINTS)
    if (!cmap.has(cp)) out.push(String.fromCodePoint(cp));
  return out;
}

/** a-zA-Z0-9 coverage for a font, from the loader-primed cache (no WASM). */
export function coverageFor(fontId: string, status: FontStatus): GlyphCoverage {
  // Base-14 fonts carry the whole standard set - always full, no cmap needed.
  if (status === "standard") return { known: true, missing: [] };
  if (isDeviceFontId(fontId)) {
    const coverage = deviceFontCoverage(familyOf(fontId));
    return coverage
      ? { known: true, missing: missingAlnumFromCmap(coverage) }
      : { known: false, missing: [] };
  }
  const handle = documentFontHandle(fontId);
  if (!handle) return { known: false, missing: [] };
  const cmap = getCachedFontGlyphMap(handle);
  if (!cmap || cmap.size === 0) return { known: false, missing: [] };
  return { known: true, missing: missingAlnumFromCmap(cmap) };
}

// Symbol/ZapfDingbats are intentionally excluded: their a-z/A-Z slots are Greek
// letters / dingbats, not Latin alphanumerics.
const STANDARD_14 = [
  "helvetica",
  "arial",
  "times",
  "timesroman",
  "timesnewroman",
  "courier",
  "couriernew",
];

// Style suffixes a genuine base-14 family may carry once separators are stripped
// (e.g. "Helvetica-BoldOblique", "ArialMT", "Times-Roman").
const BASE14_STYLE_SUFFIX = /^(bold|italic|oblique|regular|roman|mt|ps)+$/;

// Weight/width modifiers that mark a DIFFERENT font even when the name starts
// with a base-14 root (e.g. "Arial Black", "Helvetica Neue Condensed").
const NON_BASE14_MODIFIERS = [
  "black",
  "rounded",
  "narrow",
  "condensed",
  "light",
  "thin",
  "hairline",
  "semibold",
  "demibold",
  "demi",
  "medium",
  "heavy",
  "ultra",
  "display",
  "neue",
];

function isStandard14(fontId: string): boolean {
  // Callers pass the full fontId (`pdf:<ptr>:Family`); reduce to the bare
  // family first so the `pdf:<ptr>:` prefix can't defeat the prefix match.
  const f = stripSubsetTag(familyOf(fontId))
    .toLowerCase()
    .replace(/[-_,\s]/g, "");
  if (NON_BASE14_MODIFIERS.some((mod) => f.includes(mod))) return false;
  // Exact match, or a base-14 root whose remainder is ONLY a recognised style
  // suffix (Bold/Italic/Oblique/MT/PS...).
  return STANDARD_14.some(
    (p) =>
      f === p ||
      (f.startsWith(p) && BASE14_STYLE_SUFFIX.test(f.slice(p.length))),
  );
}

/** The name the font list gives a font the PDF does not name. */
export const UNNAMED_FONT = "Unknown font";

function fontNameAndStatus(
  fontId: string,
  fontSubset: boolean,
): { name: string; status: FontStatus } {
  const name = stripSubsetTag(familyOf(fontId)) || UNNAMED_FONT;
  let status: FontStatus;
  if (
    isBase14FontId(fontId) ||
    (!isDeviceFontId(fontId) && isStandard14(fontId))
  ) {
    status = "standard";
  } else if (fontSubset) {
    status = "subset";
  } else {
    status = "embedded";
  }
  return { name, status };
}

/** The {@link PageFont.key} a run's font is listed under. */
export function pageFontKey(fontId: string, fontSubset: boolean): string {
  const { name, status } = fontNameAndStatus(fontId, fontSubset);
  return `${name}|${status}`;
}

// Group every run across the given (loaded) pages into a de-duplicated list of
// fonts with an editability status.
export function analyzePageFonts(pages: PageSnapshot[]): PageFont[] {
  const map = new Map<string, PageFont>();
  for (const page of pages) {
    for (const run of page.runs) {
      const { name, status } = fontNameAndStatus(run.fontId, run.fontSubset);
      const key = `${name}|${status}`;
      const pageNo = page.pageIndex + 1;
      const existing = map.get(key);
      if (existing) {
        if (!existing.pages.includes(pageNo)) existing.pages.push(pageNo);
      } else {
        map.set(key, {
          key,
          name,
          status,
          pages: [pageNo],
          coverage: coverageFor(run.fontId, status),
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}
