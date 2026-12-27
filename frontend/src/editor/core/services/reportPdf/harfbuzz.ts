import type * as HarfBuzzModule from "harfbuzzjs";
import subsetWasmUrl from "harfbuzzjs/dist/harfbuzz-subset.wasm?url";

/**
 * HarfBuzz for the generated reports: the shaper that turns text into the glyphs a font's own rules
 * call for (joined Arabic, Indic conjuncts, Tibetan stacks), and the subsetter that cuts an embedded
 * font down to the glyphs a report draws. Both are WebAssembly, loaded on first use only.
 *
 * Marked for deletion once the app is on Embed PDF V3, which shapes, embeds and subsets fonts
 * itself. Goes with reportFonts.ts, reportFonts.test.ts and the glyph path in pdfiumDocBuilder.ts.
 */

export type HarfBuzz = typeof HarfBuzzModule;

let shaper: Promise<HarfBuzz> | null = null;

export function loadHarfBuzz(): Promise<HarfBuzz> {
  shaper ??= import("harfbuzzjs").catch((error: unknown) => {
    shaper = null;
    throw error;
  });
  return shaper;
}

interface SubsetExports {
  memory: WebAssembly.Memory;
  malloc(size: number): number;
  free(ptr: number): void;
  hb_blob_create(
    data: number,
    length: number,
    mode: number,
    userData: number,
    destroy: number,
  ): number;
  hb_blob_destroy(blob: number): void;
  hb_blob_get_data(blob: number, length: number): number;
  hb_blob_get_length(blob: number): number;
  hb_face_create(blob: number, index: number): number;
  hb_face_destroy(face: number): void;
  hb_face_reference_blob(face: number): number;
  hb_set_add(set: number, value: number): void;
  hb_subset_input_create_or_fail(): number;
  hb_subset_input_destroy(input: number): void;
  hb_subset_input_glyph_set(input: number): number;
  hb_subset_input_unicode_set(input: number): number;
  hb_subset_input_set(input: number, which: number): number;
  hb_subset_input_set_flags(input: number, flags: number): void;
  hb_subset_or_fail(face: number, input: number): number;
}

// hb-subset.h constants.
const HB_MEMORY_MODE_READONLY = 1;
const HB_SUBSET_FLAGS_NO_HINTING = 0x1;
const HB_SUBSET_FLAGS_RETAIN_GIDS = 0x2;
const HB_SUBSET_SETS_DROP_TABLE_TAG = 3;
// The PDF draws glyphs already shaped, so the shaping tables are dead weight in it.
const DROPPED_TABLES = ["GSUB", "GPOS", "GDEF", "JSTF", "morx", "kern"];

let subsetter: Promise<SubsetExports> | null = null;

// The subsetter is optional (reports embed whole fonts without it), so a stalled download must
// not hold up the report.
const SUBSETTER_LOAD_TIMEOUT_MS = 15_000;

/** Rejects if the module fails to load or takes longer than the timeout; a later call retries. */
export function loadSubsetter(): Promise<SubsetExports> {
  // Not instantiateStreaming: it needs an application/wasm content type that not every server sends.
  subsetter ??= fetch(subsetWasmUrl, {
    signal: AbortSignal.timeout(SUBSETTER_LOAD_TIMEOUT_MS),
  })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then(({ instance }) => instance.exports as unknown as SubsetExports)
    .catch((error: unknown) => {
      subsetter = null;
      throw error;
    });
  return subsetter;
}

const tag = (name: string) =>
  ((name.charCodeAt(0) << 24) |
    (name.charCodeAt(1) << 16) |
    (name.charCodeAt(2) << 8) |
    name.charCodeAt(3)) >>>
  0;

/**
 * `font` cut to `glyphIds` and the glyphs `codePoints` map to. Glyph ids are kept, so glyphs shaped
 * against the whole font draw unchanged from the subset. Null when HarfBuzz cannot subset the font.
 */
export function subsetFont(
  hb: SubsetExports,
  font: Uint8Array,
  glyphIds: Iterable<number>,
  codePoints: Iterable<number>,
): Uint8Array | null {
  const data = hb.malloc(font.length);
  if (!data) return null;
  new Uint8Array(hb.memory.buffer).set(font, data);
  const blob = hb.hb_blob_create(
    data,
    font.length,
    HB_MEMORY_MODE_READONLY,
    0,
    0,
  );
  const face = hb.hb_face_create(blob, 0);
  const input = hb.hb_subset_input_create_or_fail();
  try {
    if (!input) return null;
    const glyphs = hb.hb_subset_input_glyph_set(input);
    for (const glyph of glyphIds) hb.hb_set_add(glyphs, glyph);
    const unicodes = hb.hb_subset_input_unicode_set(input);
    for (const cp of codePoints) hb.hb_set_add(unicodes, cp);
    const dropped = hb.hb_subset_input_set(
      input,
      HB_SUBSET_SETS_DROP_TABLE_TAG,
    );
    for (const name of DROPPED_TABLES) hb.hb_set_add(dropped, tag(name));
    hb.hb_subset_input_set_flags(
      input,
      HB_SUBSET_FLAGS_RETAIN_GIDS | HB_SUBSET_FLAGS_NO_HINTING,
    );
    const subset = hb.hb_subset_or_fail(face, input);
    if (!subset) return null;
    const out = hb.hb_face_reference_blob(subset);
    const length = hb.hb_blob_get_length(out);
    const start = hb.hb_blob_get_data(out, 0);
    const bytes = new Uint8Array(hb.memory.buffer).slice(start, start + length);
    hb.hb_blob_destroy(out);
    hb.hb_face_destroy(subset);
    return bytes.length > 0 ? bytes : null;
  } finally {
    if (input) hb.hb_subset_input_destroy(input);
    hb.hb_face_destroy(face);
    hb.hb_blob_destroy(blob);
    hb.free(data);
  }
}
