import { getFontBaseUrl } from "@editor/services/fontBaseUrl";
import {
  loadServerFontBytes,
  serverFaceFor,
} from "@editor/tools/pdfTextEditor/util/serverFonts";
import {
  hasRtl,
  isRtlBase,
  visualOrder,
} from "@editor/tools/pdfTextEditor/util/bidi";
import {
  StandardFont,
  type EmbeddableFace,
  type PdfiumFont,
  type PlacedGlyph,
  type ShapingFont,
  type TextDirection,
  type TextLayout,
} from "@editor/services/pdfiumDocBuilder";
import {
  loadHarfBuzz,
  loadSubsetter,
  subsetFont,
  type HarfBuzz,
} from "@editor/services/reportPdf/harfbuzz";

/**
 * The fonts a generated report is set in: Noto Sans for Latin, Greek and Cyrillic, and the Noto face
 * of every other script the report needs, shaped with HarfBuzz so each script's letters join, stack
 * and reorder as its font's rules say. Fonts come from the server's editor font list, which bundles
 * these Noto faces; Noto Sans Regular also ships with the frontend, so a report always has Latin.
 *
 * Marked for deletion once the app is on Embed PDF V3, which shapes, embeds and subsets fonts
 * itself. Goes with harfbuzz.ts, reportFonts.test.ts and the glyph path in pdfiumDocBuilder.ts.
 */

interface ScriptFace {
  family: string;
  /**
   * Characters that need this face. Alphabetic scripts match their Script_Extensions and their
   * whole Unicode block, so punctuation and symbols Noto Sans lacks (Arabic ؟, the danda, ฿) load
   * the face even in a report with no letters of that script. CJK faces match letters only: their
   * punctuation is shared by all four, and one "。" is not worth fetching every one of them.
   */
  script: RegExp;
  /**
   * Languages written in this script, whose reports load and prefer this face: primary subtags,
   * plus full tags for app locales whose translations are in a script their primary subtag's
   * face does not cover. Report strings are not part of the text the faces are chosen from.
   */
  languages: readonly string[];
}

// JP is listed before SC so Japanese text keeps Japanese kanji forms when both are loaded.
const SCRIPT_FACES: readonly ScriptFace[] = [
  {
    family: "Noto Sans Arabic",
    script: /[\p{scx=Arabic}\u0600-\u06FF]/u,
    languages: ["ar", "fa", "ur", "ps", "ckb"],
  },
  {
    family: "Noto Sans Hebrew",
    script: /[\p{scx=Hebrew}\u0590-\u05FF]/u,
    languages: ["he", "yi"],
  },
  {
    family: "Noto Sans JP",
    script: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
    languages: ["ja"],
  },
  { family: "Noto Sans KR", script: /\p{Script=Hangul}/u, languages: ["ko"] },
  { family: "Noto Sans SC", script: /\p{Script=Han}/u, languages: ["zh"] },
  {
    family: "Noto Sans Thai",
    script: /[\p{scx=Thai}\u0E00-\u0E7F]/u,
    languages: ["th"],
  },
  {
    family: "Noto Sans Devanagari",
    script: /[\p{scx=Devanagari}\u0900-\u097F]/u,
    languages: ["hi", "mr", "ne", "sa"],
  },
  {
    family: "Noto Sans Malayalam",
    script: /[\p{scx=Malayalam}\u0D00-\u0D7F]/u,
    languages: ["ml"],
  },
  {
    family: "Noto Serif Tibetan",
    script: /[\p{scx=Tibetan}\u0F00-\u0FFF]/u,
    // The zh-BO locale's translations mix Tibetan and Chinese.
    languages: ["bo", "dz", "zh-bo"],
  },
];

const BASE_FAMILY = "Noto Sans";

// Marks and joiners belong to the letter before them, whatever face covers them alone.
const STAYS_WITH_LETTER = /\p{M}|\u200C|\u200D|[\uFE00-\uFE0F]/u;
// Spaces, digits and punctuation stay in the current face when it has them, so a run is not split.
const SHARED = /[\p{Script=Common}\p{Script=Inherited}]/u;

const MAX_CACHED_LAYOUTS = 4000;

// Kana and Han shape together: Japanese mixes them within a word.
const SHAPING_SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = [
  ["Latin", /\p{Script=Latin}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Armenian", /\p{Script=Armenian}/u],
  ["Georgian", /\p{Script=Georgian}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Hebrew", /\p{Script=Hebrew}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
  ["Bengali", /\p{Script=Bengali}/u],
  ["Gurmukhi", /\p{Script=Gurmukhi}/u],
  ["Gujarati", /\p{Script=Gujarati}/u],
  ["Oriya", /\p{Script=Oriya}/u],
  ["Tamil", /\p{Script=Tamil}/u],
  ["Telugu", /\p{Script=Telugu}/u],
  ["Kannada", /\p{Script=Kannada}/u],
  ["Malayalam", /\p{Script=Malayalam}/u],
  ["Sinhala", /\p{Script=Sinhala}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["Lao", /\p{Script=Lao}/u],
  ["Tibetan", /\p{Script=Tibetan}/u],
  ["Myanmar", /\p{Script=Myanmar}/u],
  ["Khmer", /\p{Script=Khmer}/u],
  ["Ethiopic", /\p{Script=Ethiopic}/u],
  ["Hangul", /\p{Script=Hangul}/u],
  ["CJK", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u],
];

/**
 * The script HarfBuzz must shape `ch` with, or null for a character that takes the script of the
 * letters around it (spaces, digits, punctuation, marks). A script not listed here is "Other".
 */
export function shapingScriptOf(ch: string): string | null {
  if (SHARED.test(ch)) return null;
  return (
    SHAPING_SCRIPTS.find(([, pattern]) => pattern.test(ch))?.[0] ?? "Other"
  );
}

class ReportFace implements EmbeddableFace {
  readonly key: string;
  readonly font: InstanceType<HarfBuzz["Font"]>;
  readonly upem: number;
  private readonly bytes: Uint8Array;
  private readonly unicodes: ReadonlySet<number>;
  private readonly subsetter: Awaited<ReturnType<typeof loadSubsetter>> | null;

  constructor(
    hb: HarfBuzz,
    key: string,
    bytes: Uint8Array,
    subsetter: Awaited<ReturnType<typeof loadSubsetter>> | null,
  ) {
    this.key = key;
    this.bytes = bytes;
    this.subsetter = subsetter;
    const face = new hb.Face(new hb.Blob(bytes));
    this.font = new hb.Font(face);
    this.upem = face.upem;
    this.unicodes = new Set(face.collectUnicodes());
  }

  covers(cp: number): boolean {
    return this.unicodes.has(cp);
  }

  subset(glyphIds: ReadonlySet<number>, codePoints: ReadonlySet<number>) {
    if (!this.subsetter) return this.bytes;
    return (
      subsetFont(this.subsetter, this.bytes, glyphIds, codePoints) ?? this.bytes
    );
  }
}

interface StackFace {
  face: ReportFace;
  /** Drawn emboldened because the family has no bold face. */
  syntheticBold: boolean;
}

/** A glyph laid out at 1pt, so a layout scales to any size. */
interface UnitGlyph {
  face: StackFace;
  glyphId: number;
  x: number;
  y: number;
  codePoint?: number;
  actualText?: string;
}

interface UnitLayout {
  width: number;
  glyphs: UnitGlyph[];
}

interface Range {
  start: number;
  end: number;
}

/**
 * Lays text out across a stack of faces: each character goes to the first face that has it, and
 * each run of one direction, face and script is shaped by HarfBuzz. Glyphs come back left to right
 * in drawing order.
 */
class ShapedFont implements ShapingFont {
  private readonly cache = new Map<string, UnitLayout>();
  private readonly hb: HarfBuzz;
  private readonly faces: readonly StackFace[];
  private readonly language: string;

  constructor(hb: HarfBuzz, faces: readonly StackFace[], language: string) {
    this.hb = hb;
    this.faces = faces;
    this.language = language;
  }

  widthOfTextAtSize(text: string, size: number): number {
    return this.unitLayout(text, "auto").width * size;
  }

  heightAtSize(size: number): number {
    return size * 1.2;
  }

  layout(text: string, size: number, direction: TextDirection): TextLayout {
    const unit = this.unitLayout(text, direction);
    return {
      width: unit.width * size,
      glyphs: unit.glyphs.map((glyph): PlacedGlyph => ({
        face: glyph.face.face,
        glyphId: glyph.glyphId,
        x: glyph.x * size,
        y: glyph.y * size,
        codePoint: glyph.codePoint,
        actualText: glyph.actualText,
        syntheticBold: glyph.face.syntheticBold,
      })),
    };
  }

  private unitLayout(text: string, direction: TextDirection): UnitLayout {
    const key = `${direction}\u0000${text}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const rtlBase =
      direction === "rtl" || (direction === "auto" && isRtlBase(text));
    const glyphs: UnitGlyph[] = [];
    let x = 0;
    for (const run of directionRuns(text, rtlBase)) {
      const shapingRuns = this.shapingRuns(text, run);
      if (run.rtl) shapingRuns.reverse();
      for (const shapingRun of shapingRuns) {
        x = this.shape(text, shapingRun, run.rtl, x, glyphs);
      }
    }
    const layout = { width: x, glyphs };
    if (this.cache.size >= MAX_CACHED_LAYOUTS) this.cache.clear();
    this.cache.set(key, layout);
    return layout;
  }

  /**
   * Splits on a script change as well as a face change: HarfBuzz shapes a run as the script of its
   * first letter, so Devanagari after Latin in one face would keep its vowel signs in logical order.
   */
  private shapingRuns(
    text: string,
    { start, end }: Range,
  ): Array<Range & { face: number }> {
    const runs: Array<Range & { face: number }> = [];
    let current = -1;
    let runScript: string | null = null;
    let offset = start;
    for (const ch of text.slice(start, end)) {
      const face = this.faceFor(ch, current);
      const script = shapingScriptOf(ch);
      const scriptChanges =
        script !== null && runScript !== null && script !== runScript;
      if (face !== current || scriptChanges || runs.length === 0) {
        runs.push({ start: offset, end: offset + ch.length, face });
        runScript = script;
      } else {
        runs[runs.length - 1].end = offset + ch.length;
        runScript ??= script;
      }
      current = face;
      offset += ch.length;
    }
    return runs;
  }

  private faceFor(ch: string, current: number): number {
    const cp = ch.codePointAt(0)!;
    if (current >= 0 && STAYS_WITH_LETTER.test(ch)) return current;
    if (
      current >= 0 &&
      SHARED.test(ch) &&
      this.faces[current].face.covers(cp)
    ) {
      return current;
    }
    const covering = this.faces.findIndex(({ face }) => face.covers(cp));
    if (covering >= 0) return covering;
    return Math.max(current, 0);
  }

  /** Shapes `run` and appends its glyphs from `x`; returns the x after them. */
  private shape(
    text: string,
    run: Range & { face: number },
    rtl: boolean,
    x: number,
    out: UnitGlyph[],
  ): number {
    const { hb } = this;
    const stackFace = this.faces[run.face];
    const { face } = stackFace;
    const buffer = new hb.Buffer();
    // The whole string goes in as context, so letters join across a face boundary.
    buffer.addText(text, run.start, run.end - run.start);
    buffer.setDirection(rtl ? hb.Direction.RTL : hb.Direction.LTR);
    buffer.setLanguage(this.language);
    buffer.guessSegmentProperties();
    hb.shape(face.font, buffer);
    const glyphs = buffer.getGlyphInfosAndPositions();
    const scale = 1 / face.upem;

    const starts = [...new Set(glyphs.map((glyph) => glyph.cluster))].sort(
      (a, b) => a - b,
    );
    const clusterEnd = new Map(
      starts.map((start, i) => [start, starts[i + 1] ?? run.end]),
    );
    const glyphsPerCluster = new Map<number, number>();
    for (const glyph of glyphs) {
      glyphsPerCluster.set(
        glyph.cluster,
        (glyphsPerCluster.get(glyph.cluster) ?? 0) + 1,
      );
    }
    const labelled = new Set<number>();

    for (const glyph of glyphs) {
      const source = text.slice(glyph.cluster, clusterEnd.get(glyph.cluster));
      const codePoint = source.codePointAt(0)!;
      const plain =
        glyphsPerCluster.get(glyph.cluster) === 1 &&
        [...source].length === 1 &&
        face.font.glyph(codePoint) === glyph.codepoint;
      const placed: UnitGlyph = {
        face: stackFace,
        glyphId: glyph.codepoint,
        x: x + (glyph.xOffset ?? 0) * scale,
        y: (glyph.yOffset ?? 0) * scale,
      };
      if (plain) {
        placed.codePoint = codePoint;
      } else {
        // A shaped glyph has no character of its own: its cluster's text is carried on one glyph.
        placed.actualText = labelled.has(glyph.cluster) ? "" : source;
        labelled.add(glyph.cluster);
      }
      out.push(placed);
      x += (glyph.xAdvance ?? 0) * scale;
    }
    return x;
  }
}

/**
 * The direction runs of `text` in visual order, each a stretch of the string read one way. A run
 * whose characters are not contiguous in the string is split where they break.
 */
function directionRuns(
  text: string,
  rtlBase: boolean,
): Array<Range & { rtl: boolean }> {
  if (!rtlBase && !hasRtl(text)) {
    return [{ start: 0, end: text.length, rtl: false }];
  }
  const { order, rightToLeft } = visualOrder(text, rtlBase);
  const runs: Array<Range & { rtl: boolean }> = [];
  let groupStart = 0;
  for (let k = 1; k <= order.length; k++) {
    if (k < order.length && rightToLeft[k] === rightToLeft[groupStart])
      continue;
    const rtl = rightToLeft[groupStart];
    const indices = order.slice(groupStart, k).sort((a, b) => a - b);
    const pieces: Range[] = [];
    for (const index of indices) {
      const last = pieces[pieces.length - 1];
      if (last && last.end === index) last.end = index + 1;
      else pieces.push({ start: index, end: index + 1 });
    }
    if (rtl) pieces.reverse();
    for (const piece of pieces) runs.push({ ...piece, rtl });
    groupStart = k;
  }
  return runs;
}

function primaryLanguage(language: string): string {
  return language.split(/[-_]/)[0].toLowerCase();
}

/** The script faces `text` needs, the report language's own script first. */
export function scriptFacesFor(language: string, text: string): ScriptFace[] {
  const tag = language.toLowerCase().replace("_", "-");
  const primary = primaryLanguage(language);
  const writes = (face: ScriptFace) =>
    face.languages.includes(primary) || face.languages.includes(tag);
  const needed = SCRIPT_FACES.filter(
    (face) => writes(face) || face.script.test(text),
  );
  return needed.sort((a, b) => Number(writes(b)) - Number(writes(a)));
}

async function fetchBundledRegular(): Promise<Uint8Array | null> {
  try {
    // Resolve per call: on desktop the backend port is discovered after
    // startup and the bundle ships no copy of this face.
    const response = await fetch(`${getFontBaseUrl()}/NotoSans-Regular.ttf`);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** A regular and a bold font for a report. */
export interface ReportFonts {
  regular: PdfiumFont;
  bold: PdfiumFont;
}

const STANDARD_FONTS: ReportFonts = {
  regular: new StandardFont("Helvetica"),
  bold: new StandardFont("Helvetica-Bold"),
};

/**
 * Loads the faces for a report in `language` whose content is `text`: every script `text` uses
 * gets its face. A script whose face cannot be loaded is drawn from the faces that did load,
 * showing a missing-glyph box where none has it. When the shaper or Noto Sans itself cannot be
 * loaded, returns Helvetica, which draws a Latin-only report and throws on any other text.
 */
export async function loadReportFonts(
  language: string,
  text: string,
): Promise<ReportFonts> {
  const scripts = scriptFacesFor(language, text);
  const [hb, subsetter, regularBytes, boldBytes, ...scriptBytes] =
    await Promise.all([
      loadHarfBuzz().catch(() => null),
      loadSubsetter().catch(() => null),
      loadServerFontBytes(BASE_FAMILY).then(
        (bytes) => bytes ?? fetchBundledRegular(),
      ),
      loadServerFontBytes(`${BASE_FAMILY} Bold`),
      ...scripts.map((face) => loadServerFontBytes(face.family)),
    ]);
  if (!hb || !regularBytes) return STANDARD_FONTS;
  const regular = new ReportFace(hb, BASE_FAMILY, regularBytes, subsetter);
  const realBold =
    boldBytes && serverFaceFor(`${BASE_FAMILY} Bold`)?.bold
      ? new ReportFace(hb, `${BASE_FAMILY} Bold`, boldBytes, subsetter)
      : null;
  const scriptFaces = scripts.flatMap((script, i) => {
    const bytes = scriptBytes[i];
    return bytes ? [new ReportFace(hb, script.family, bytes, subsetter)] : [];
  });

  const regularStack: StackFace[] = [regular, ...scriptFaces].map((face) => ({
    face,
    syntheticBold: false,
  }));
  const boldStack: StackFace[] = [
    realBold
      ? { face: realBold, syntheticBold: false }
      : { face: regular, syntheticBold: true },
    ...scriptFaces.map((face) => ({ face, syntheticBold: true })),
  ];
  return {
    regular: new ShapedFont(hb, regularStack, language),
    bold: new ShapedFont(hb, boldStack, language),
  };
}
