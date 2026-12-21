import {
  getFontBaseUrl,
  resolveFontBaseUrl,
} from "@editor/services/fontBaseUrl";
import type {
  FontEntry,
  FontFallbackConfig,
  FontVariant,
} from "@embedpdf/engines";
import { FontCharset } from "@embedpdf/models";

const liberation = (family: "Sans" | "Serif" | "Mono"): FontVariant[] => [
  { url: `Liberation${family}-Regular.ttf`, weight: 400 },
  { url: `Liberation${family}-Bold.ttf`, weight: 700 },
  { url: `Liberation${family}-Italic.ttf`, weight: 400, italic: true },
  { url: `Liberation${family}-BoldItalic.ttf`, weight: 700, italic: true },
];

// The WASM PDFium build ships no standard-14 fonts, so a document's
// non-embedded Helvetica or Arial is drawn with this face. It must share their
// advance widths: a wider face overruns the PDF's glyph positions, swallowing
// word spaces or pushing justified lines past the margin.
const METRIC_COMPATIBLE_SANS = liberation("Sans");

/** `fontFamilies` is read by the engine patch in scripts/embedpdfFontFallbackPatch.mts. */
export type LocalFontFallbackConfig = FontFallbackConfig & {
  fontFamilies: Record<"serif" | "monospace" | "wide", FontEntry>;
};

/**
 * Fonts the engine substitutes for characters missing from a document.
 *
 * Must always return the object: the EmbedPDF engine selects its jsDelivr
 * defaults when `fontFallback` is omitted, and disables fallback entirely when
 * it is `null`. The files live in the backend's bundled font set and are
 * served from `/fonts`; keeping the base on that route is what keeps the CDN
 * out of the render path. Charsets without a face (SYMBOL) resolve to
 * `defaultFont`.
 */
export function getLocalFontFallbackConfig(): LocalFontFallbackConfig {
  return buildFontFallbackConfig(getFontBaseUrl());
}

export async function resolveLocalFontFallbackConfig(): Promise<LocalFontFallbackConfig> {
  return buildFontFallbackConfig(await resolveFontBaseUrl());
}

function buildFontFallbackConfig(baseUrl: string): LocalFontFallbackConfig {
  return {
    baseUrl,
    defaultFont: "NotoSans-Regular.ttf",
    fonts: {
      [FontCharset.ANSI]: METRIC_COMPATIBLE_SANS,
      [FontCharset.DEFAULT]: METRIC_COMPATIBLE_SANS,
      [FontCharset.CYRILLIC]: METRIC_COMPATIBLE_SANS,
      [FontCharset.GREEK]: METRIC_COMPATIBLE_SANS,
      [FontCharset.VIETNAMESE]: "NotoSans-Regular.ttf",
      [FontCharset.EASTERNEUROPEAN]: METRIC_COMPATIBLE_SANS,
      [FontCharset.ARABIC]: "NotoSansArabic-Regular.ttf",
      [FontCharset.HEBREW]: "NotoSansHebrew-Regular.ttf",
      [FontCharset.THAI]: "NotoSansThai-Regular.ttf",
      // One pan-CJK face instead of four per-language Noto fonts.
      [FontCharset.SHIFTJIS]: "DroidSansFallbackFull.ttf",
      [FontCharset.HANGEUL]: "DroidSansFallbackFull.ttf",
      [FontCharset.GB2312]: "DroidSansFallbackFull.ttf",
      [FontCharset.CHINESEBIG5]: "DroidSansFallbackFull.ttf",
    },
    // Times, Courier and Verdana counterparts with matching widths; selected
    // by the local @embedpdf/engines patch (scripts/embedpdfFontFallbackPatch.mts).
    fontFamilies: {
      serif: liberation("Serif"),
      monospace: liberation("Mono"),
      wide: [
        { url: "DejaVuSans.ttf", weight: 400 },
        { url: "DejaVuSans-Bold.ttf", weight: 700 },
        { url: "DejaVuSans-Oblique.ttf", weight: 400, italic: true },
        { url: "DejaVuSans-BoldOblique.ttf", weight: 700, italic: true },
      ],
    },
  };
}
