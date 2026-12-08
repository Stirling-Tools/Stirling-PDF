// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  emitFillRect,
  getDroppedBase14Chars,
  resetDroppedBase14Chars,
} from "@editor/tools/pdfTextEditor/commands/editTextHelpers";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { TextRun } from "@editor/tools/pdfTextEditor/model/TextRun";
import {
  measureScanInk,
  renderLuma,
} from "@editor/tools/pdfTextEditor/pdfium/BackgroundSampler";
import { readMatrix } from "@editor/tools/pdfTextEditor/commands/textPieces";
import {
  drawnBlockStyle,
  isScanRun,
  scanBlockMisaligned,
  scanBlockOffInk,
  scanDrawnFont,
  prefitScanRun,
  renderScanEdit,
  scanDrawnSize,
  scanEditOf,
  wrapScanText,
  scanRunNeedsFit,
  scanTypingDropped,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import {
  CLOSE_CALL,
  preferredScanFace,
  preferredStyle,
  setPreferredScanFace,
  type RankedStyle,
  type ScanStyle,
} from "@editor/tools/pdfTextEditor/commands/scanFit";
import { isEvenlySpaced } from "@editor/tools/pdfTextEditor/commands/scanStyle";
import { SetScanStyleCommand } from "@editor/tools/pdfTextEditor/commands/SetScanStyleCommand";
import { DeleteObjectCommand } from "@editor/tools/pdfTextEditor/commands/DeleteObjectCommand";
import {
  SERVER_FONTS_URL,
  forgetServerFontList,
} from "@editor/tools/pdfTextEditor/util/serverFonts";
import {
  COURIER,
  HELVETICA,
  TIMES,
  faceCovers,
  faceFromBytes,
  loadScriptScanFaces,
  _resetScanFacesForTests,
  scanScriptsOf,
  _setBundledScanFacesForTests,
  type Face,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import { registerFontBytes } from "@editor/tools/pdfTextEditor/util/localFonts";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";
import {
  FONT_DIR,
  buildScan,
  readBundledFaces,
  type ScanLineSpec,
  type ScanOptions,
} from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";

const SENTENCES = [
  "Invoice 4471 for Jane Example is due on 30 June",
  "Please return the signed copy to our Leeds office",
];

let bundled: Face[] = [];

beforeAll(async () => {
  const wasmPath = createRequire(import.meta.url).resolve(
    "@embedpdf/pdfium/pdfium.wasm",
  );
  const wasmBytes = await readFile(wasmPath);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Promise.resolve(
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
      ),
    ),
  );
  bundled = await readBundledFaces();
});

beforeEach(() => {
  _setBundledScanFacesForTests(bundled);
});

afterAll(() => {
  _resetScanFacesForTests();
  vi.unstubAllGlobals();
});

interface Sample extends ScanLineSpec {
  accept: string;
  bold: boolean;
}

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function choicesFor(
  doc: EditorDocument,
  page: Page,
  run: TextRun,
): Promise<RankedStyle[]> {
  while (!prefitScanRun(doc, page, run, performance.now() + 50))
    await nextTick();
  return scanEditOf(doc, run)?.block?.ranked ?? [];
}

async function choicesByLine(
  doc: EditorDocument,
  page: Page,
  samples: Sample[],
): Promise<Array<RankedStyle[]>> {
  const runs = page.runs.filter(isScanRun);
  const out: Array<RankedStyle[]> = [];
  for (const [i] of samples.entries()) {
    const baseline = page.height - 48 * (i + 0.7);
    const run = runs.find((r) => Math.abs(r.matrix.f - baseline) < 6);
    out.push(run ? await choicesFor(doc, page, run) : []);
  }
  return out;
}

// Saving subsets embedded fonts, which tags their names (ABCDEF+Carlito).
const SUBSET_TAG = /^[A-Z]{6}\+/;

function drawnFontNames(doc: EditorDocument, ptrs: number[]): string[] {
  const m = doc.module;
  return ptrs.map((p) => {
    const font = m.FPDFTextObj_GetFont(p);
    const len = m.FPDFFont_GetBaseFontName(font, 0, 0);
    const buf = m.pdfium.wasmExports.malloc(len);
    try {
      m.FPDFFont_GetBaseFontName(font, buf, len);
      return m.pdfium.UTF8ToString(buf).replace(SUBSET_TAG, "");
    } finally {
      m.pdfium.wasmExports.free(buf);
    }
  });
}

function boldCut(choice: RankedStyle | undefined): boolean {
  if (!choice) return false;
  const { face, style } = choice;
  return style.family === face.bold && face.bold !== face.family;
}

const line = (
  family: string,
  accept: string,
  i: number,
  bold = false,
): Sample => ({
  family,
  text: SENTENCES[i % SENTENCES.length],
  size: 12,
  accept,
  bold,
});

describe("spotting typewriter spacing", () => {
  const PITCH = 7.2;
  const centresOn = (text: string, cell: number) =>
    [...text].flatMap((ch, i) => (/\s/.test(ch) ? [] : [i * cell]));

  test("reads a monospaced line with spaces as typewriter text", () => {
    for (const text of [
      "Invoice 4471 for Jane Example is due on 30 June",
      "DATE OF BIRTH 12 MAY 1987",
    ])
      expect(isEvenlySpaced(centresOn(text, PITCH), text)).toBe(true);
  });

  test("does not read proportional glyph steps as typewriter text", () => {
    const text = "Invoice for Jane Example";
    let x = 0;
    const centres = [...text].flatMap((ch, i) => {
      x += PITCH * (0.5 + ((i * 7) % 5) * 0.17);
      return /\s/.test(ch) ? [] : [x];
    });
    expect(isEvenlySpaced(centres, text)).toBe(false);
  });
});

describe("letting a picked face win close calls", () => {
  const doc = {} as EditorDocument;
  const style = (family: string): ScanStyle => ({
    family,
    fontSize: 12,
    stretch: 1,
    ink: { r: 0, g: 0, b: 0, a: 255 },
    weight: 0,
    hollow: 0,
    softness: 0,
  });
  const ranked: RankedStyle[] = [
    { face: HELVETICA, style: style("Helvetica"), score: 0.9 },
    { face: TIMES, style: style("Times-Roman"), score: 0.9 - CLOSE_CALL / 2 },
    { face: COURIER, style: style("Courier"), score: 0.9 - CLOSE_CALL * 2 },
  ];
  const drawnWith = (label: string | null) => {
    setPreferredScanFace(doc, label);
    return preferredStyle(doc, ranked)?.family ?? null;
  };

  test("draws a pick that is a close call", () => {
    expect(drawnWith(TIMES.label)).toBe("Times-Roman");
  });

  test("keeps the best fit when the pick is well behind it", () => {
    expect(drawnWith(COURIER.label)).toBeNull();
  });

  test("keeps the best fit when the pick is not among the choices", () => {
    expect(drawnWith("Calibri (Carlito)")).toBeNull();
    expect(drawnWith(null)).toBeNull();
  });

  test("still draws the pick once it is the best fit", () => {
    expect(drawnWith(HELVETICA.label)).toBe("Helvetica");
  });
});

describe("matching a face to scanned text", () => {
  const SCAN: ScanOptions = { dpi: 200, blur: 0.5, noise: 6 };
  const samples: Sample[] = [
    line("Carlito", "Calibri (Carlito)", 0),
    line("Caladea Bold", "Cambria (Caladea)", 1, true),
    line("Helvetica-Bold", "Helvetica / Arial", 0, true),
    line("Times-Roman", "Times", 1),
    line("Courier", "Courier", 0),
    line("DejaVu Sans", "DejaVu Sans", 1),
  ];

  test(
    "names the face each line was typeset in",
    { timeout: 240_000 },
    async () => {
      const { doc, page } = await buildScan(samples, SCAN);
      try {
        const picked = await choicesByLine(doc, page, samples);
        const report = samples.map((s, i) => ({
          set: s.family,
          picked: picked[i][0]?.face.label ?? null,
          bold: boldCut(picked[i][0]),
        }));
        expect(report).toEqual(
          samples.map((s) => ({
            set: s.family,
            picked: s.accept,
            bold: s.bold,
          })),
        );
        const scores = picked[0].map((c) => c.score);
        expect([...scores].sort((a, b) => b - a)).toEqual(scores);
        expect(new Set(picked[0].map((c) => c.face.label)).size).toBe(3);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "fits a block in short slices and reaches the same face",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan([samples[0]], SCAN);
      try {
        const run = page.runs.find(isScanRun)!;
        let slices = 0;
        while (!prefitScanRun(doc, page, run, 0)) {
          slices++;
          await nextTick();
        }
        expect(slices).toBeGreaterThan(1);
        expect(scanEditOf(doc, run)!.block?.style.family).toBe("Carlito");
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "a picked face wins a close call and stays once the block is drawn",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ ...samples[0], text: "Quarterly review" }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const [best, runnerUp] = await choicesFor(doc, page, run);
        expect(runnerUp.score).toBeGreaterThanOrEqual(best.score - CLOSE_CALL);
        setPreferredScanFace(doc, runnerUp.face.label);
        const state = scanEditOf(doc, run)!;
        const drawnFamily = () =>
          drawnFontNames(doc, state.textPtrs).map((n) => n.replace(/ /g, ""));
        renderScanEdit(doc, page, run, state, "Quiz");
        expect(drawnFamily()).toContain(
          runnerUp.style.family.replace(/ /g, ""),
        );
        expect(drawnBlockStyle(doc, state)).toBe(runnerUp.style);
        setPreferredScanFace(doc, null);
        renderScanEdit(doc, page, run, state, "Quizzes");
        expect(drawnFamily()).toContain(
          runnerUp.style.family.replace(/ /g, ""),
        );
        expect(drawnBlockStyle(doc, state)).toBe(runnerUp.style);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "a picked face still wins when the block's first edit only deleted words",
    { timeout: 120_000 },
    async () => {
      const sample = { ...samples[0], text: "Quarterly review" };
      const probe = await buildScan([sample], SCAN);
      let runnerUp: RankedStyle;
      try {
        const run = probe.page.runs.find(isScanRun)!;
        runnerUp = (await choicesFor(probe.doc, probe.page, run))[1];
      } finally {
        probe.doc.dispose();
      }
      const { doc, page } = await buildScan([sample], SCAN);
      try {
        const run = page.runs.find(isScanRun)!;
        setPreferredScanFace(doc, runnerUp.face.label);
        const state = scanEditOf(doc, run)!;
        expect(renderScanEdit(doc, page, run, state, "Quarterly")).toBe(true);
        expect(state.block).toBeUndefined();
        renderScanEdit(doc, page, run, state, "Quarterly reviews");
        expect(drawnBlockStyle(doc, state)?.family).toBe(runnerUp.style.family);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "undoing a pick redraws the block in its own best face",
    { timeout: 120_000 },
    async () => {
      const lines = [samples[0], { ...samples[0], text: "Quarterly review" }];
      const { doc, page } = await buildScan(lines, SCAN);
      try {
        const run = page.runs.filter(isScanRun)[1];
        const ranked = await choicesFor(doc, page, run);
        const runnerUp = ranked[1];
        expect(runnerUp.score).toBeGreaterThanOrEqual(
          ranked[0].score - CLOSE_CALL,
        );
        const state = scanEditOf(doc, run)!;
        renderScanEdit(doc, page, run, state, "Quiz");
        const band = {
          x: run.bounds.x - 4,
          y: run.bounds.y,
          width: run.bounds.width + 8,
          height: run.bounds.height,
        };
        const best = renderLuma(doc.module, page, band, 0)!.data;
        const pick = new SetScanStyleCommand({
          pageIndex: 0,
          runId: run.id,
          choice: runnerUp,
        });
        pick.apply(doc);
        expect(preferredScanFace(doc)).toBe(runnerUp.face.label);
        expect(renderLuma(doc.module, page, band, 0)!.data).not.toEqual(best);
        pick.revert(doc);
        expect(preferredScanFace(doc)).toBeNull();
        expect(renderLuma(doc.module, page, band, 0)!.data).toEqual(best);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "scores the picked font in an untouched block that did not offer it",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan([samples[0]], SCAN);
      try {
        const run = page.runs.find(isScanRun)!;
        const before = await choicesFor(doc, page, run);
        expect(before.map((c) => c.face.label)).not.toContain("Courier");
        setPreferredScanFace(doc, "Courier");
        expect(scanRunNeedsFit(doc, run)).toBe(true);
        const after = await choicesFor(doc, page, run);
        expect(scanRunNeedsFit(doc, run)).toBe(false);
        expect(scanEditOf(doc, run)!.block!.preferred).toBe("Courier");
        expect(
          after.every((c) => before.includes(c) || c.face.label === "Courier"),
        ).toBe(true);
      } finally {
        doc.dispose();
      }
    },
  );
});

function inkProfile(
  page: Page,
  doc: EditorDocument,
  x: number,
  width: number,
  baseline: number,
) {
  return renderLuma(
    doc.module,
    page,
    { x, y: baseline - 4, width, height: 16 },
    0,
  )!;
}

function likeness(
  a: { data: Float32Array; width: number; height: number },
  b: { data: Float32Array; width: number; height: number },
): number {
  const firstInk = (img: typeof a) => {
    for (let x = 0; x < img.width; x++)
      for (let y = 0; y < img.height; y++)
        if (img.data[y * img.width + x] < 128) return x;
    return 0;
  };
  const ax = firstInk(a);
  const bx = firstInk(b);
  const w = Math.min(a.width - ax, b.width - bx);
  const h = Math.min(a.height, b.height);
  const pa: number[] = [];
  const pb: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      pa.push(a.data[y * a.width + ax + x]);
      pb.push(b.data[y * b.width + bx + x]);
    }
  const mean = (v: number[]) => v.reduce((p, q) => p + q, 0) / v.length;
  const ma = mean(pa);
  const mb = mean(pb);
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < pa.length; i++) {
    ab += (pa[i] - ma) * (pb[i] - mb);
    aa += (pa[i] - ma) ** 2;
    bb += (pb[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

async function staticFace(family: string, file: string): Promise<Face | null> {
  const bytes = new Uint8Array(await readFile(path.join(FONT_DIR, file)));
  registerFontBytes(family, bytes);
  return faceFromBytes(
    { label: family, family, bold: `${family} Bold`, source: "bundled" },
    bytes,
    null,
  );
}

async function savedText(doc: EditorDocument): Promise<string> {
  const blob = await exportToBlob(doc);
  const back = await EditorDocument.open(
    new Uint8Array(await blob.arrayBuffer()),
  );
  try {
    const page = back.page(0);
    PdfiumTextReader.populate(back, page);
    return page.runs.map((r) => r.text).join(" ");
  } finally {
    back.dispose();
  }
}

async function savedFonts(doc: EditorDocument) {
  const blob = await exportToBlob(doc);
  const text = new TextDecoder("latin1").decode(await blob.arrayBuffer());
  return {
    names: [
      ...new Set(
        [...text.matchAll(/\/BaseFont\s*\/([^\s/<>[\]()]+)/g)].map((m) =>
          m[1].replace(SUBSET_TAG, ""),
        ),
      ),
    ],
    embedded: text.split("/FontFile2").length - 1,
  };
}

describe("what an edit leaves in the saved file", () => {
  test("keeps only the face the edit draws", { timeout: 120_000 }, async () => {
    const { doc, page } = await buildScan(
      [
        {
          family: "Carlito",
          text: SENTENCES[0],
          size: 12,
        },
      ],
      {
        dpi: 300,
        blur: 0.3,
        noise: 4,
      },
    );
    try {
      const run = page.runs.find(isScanRun)!;
      const [top] = await choicesFor(doc, page, run);
      expect(top.style.family).toBe("Carlito");
      const state = scanEditOf(doc, run)!;
      state.override.style = { ...top.style, softness: 0 };
      renderScanEdit(doc, page, run, state, run.text.replace("Jane", "Quiz"));
      expect(drawnFontNames(doc, state.textPtrs)).toContain("Carlito");
      const saved = await savedFonts(doc);
      expect(saved.embedded).toBe(1);
      expect(saved.names.filter((n) => !n.startsWith("Helvetica"))).toEqual([
        "Carlito",
      ]);
    } finally {
      doc.dispose();
    }
  });
});

describe("softening typed words to the scan", () => {
  test(
    "keeps the ascenders and descenders the replaced word did not have",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6 },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const [top] = await choicesFor(doc, page, run);
        expect(top.style.softness).toBeGreaterThan(0);
        const state = scanEditOf(doc, run)!;
        const on = state.lines[0].words.find((w) => w.text.trim() === "on")!;
        const baseline = state.lines[0].baseline;
        const inked = (bottom: number, top: number) => {
          const img = renderLuma(
            doc.module,
            page,
            {
              x: on.x,
              y: baseline + bottom,
              width: on.right - on.x,
              height: top - bottom,
            },
            0,
          )!;
          return img.data.filter((l) => l < 128).length;
        };
        renderScanEdit(doc, page, run, state, run.text.replace(" on ", " by "));
        expect(state.classes).toEqual([]);
        expect(inked(7, 9)).toBeGreaterThan(0);
        expect(inked(-2.5, -1)).toBeGreaterThan(0);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("editing sideways scanned text", () => {
  const SCAN: ScanOptions = { dpi: 200, blur: 0.5, noise: 6 };
  const line: ScanLineSpec = {
    family: "Carlito",
    text: "Invoice 4471 for Jane Example is due on 30 June",
    size: 12,
  };

  test(
    "fits the face upright and draws the edit turned back",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan([line], {
        ...SCAN,
        sideways: true,
      });
      try {
        const run = page.runs.find(
          (r) => isScanRun(r) && r.text.includes("Jane"),
        )!;
        expect((await choicesFor(doc, page, run))[0]?.face.label).toBe(
          "Calibri (Carlito)",
        );
        const band = {
          x: run.bounds.x - 4,
          y: run.bounds.y,
          width: run.bounds.width + 8,
          height: run.bounds.height,
        };
        const before = renderLuma(doc.module, page, band, 0)!.data;
        renderScanEdit(
          doc,
          page,
          run,
          scanEditOf(doc, run)!,
          run.text.replace("Jane", "Mary"),
        );
        const after = renderLuma(doc.module, page, band, 0)!.data;
        let changed = 0;
        for (let i = 0; i < before.length; i++)
          if (Math.abs(before[i] - after[i]) > 40) changed++;
        expect(changed).toBeGreaterThan(50);
        expect(await savedText(doc)).toContain("Mary");
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("the font a scanned block is drawn in", () => {
  test(
    "is the family the user picked, even before the block is fitted",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6 },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        state.override = { ...state.override, family: "Courier" };
        expect(scanDrawnFont(doc, run)?.family).toBe("Courier");
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("wrapping scanned text to a width", () => {
  test(
    "moves the overflow to a new line and still draws the edit",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6 },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const full = words[words.length - 1].right - words[0].x;
        expect(wrapScanText(doc, page, run, full * 2)).toBe(run.text);
        const wrapped = wrapScanText(doc, page, run, full * 0.6)!;
        expect(wrapped.split("\n").length).toBeGreaterThan(1);
        expect(wrapped.replace(/\n/g, " ")).toBe(run.text);
        expect(renderScanEdit(doc, page, run, state, wrapped)).toBe(true);
        expect(run.text).toBe(wrapped);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "measures at the size the user picked",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6 },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const full = words[words.length - 1].right - words[0].x;
        state.override = { ...state.override, fontSize: 24 };
        const wrapped = wrapScanText(doc, page, run, full * 1.2)!;
        expect(wrapped.split("\n").length).toBeGreaterThan(1);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "does not wrap onto text further down the page",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        SENTENCES.map((text) => ({ family: "Carlito", text, size: 12 })),
        { dpi: 200, blur: 0.5, noise: 6 },
      );
      try {
        const run = page.runs.filter(isScanRun)[0];
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const full = words[words.length - 1].right - words[0].x;
        expect(
          wrapScanText(doc, page, run, full * 0.6)!.split("\n").length,
        ).toBeGreaterThan(1);
        expect(wrapScanText(doc, page, run, full * 0.25)).toBe(run.text);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("editing scanned text on a page turned with /Rotate", () => {
  test("fits the face and draws the edit", { timeout: 120_000 }, async () => {
    const { doc, page } = await buildScan(
      [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
      { dpi: 200, blur: 0.5, noise: 6, rotate: 1 },
    );
    try {
      const run = page.runs.find(isScanRun)!;
      expect((await choicesFor(doc, page, run))[0]?.face.label).toBe(
        "Calibri (Carlito)",
      );
      const state = scanEditOf(doc, run)!;
      const jane = state.lines[0].words.find((w) => w.text.trim() === "Jane")!;
      const band = {
        x: jane.x - 1,
        y: state.lines[0].baseline - 3,
        width: jane.right - jane.x + 2,
        height: 13,
      };
      const before = renderLuma(doc.module, page, band, 0)!.data;
      renderScanEdit(doc, page, run, state, run.text.replace("Jane", "Mary"));
      const after = renderLuma(doc.module, page, band, 0)!.data;
      let changed = 0;
      for (let i = 0; i < before.length; i++)
        if (Math.abs(before[i] - after[i]) > 40) changed++;
      expect(changed).toBeGreaterThan(50);
      expect(state.textPtrs.length).toBeGreaterThan(0);
    } finally {
      doc.dispose();
    }
  });

  test(
    "fits the face of a sideways scan on a turned page",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6, sideways: true, rotate: 1 },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        expect((await choicesFor(doc, page, run))[0]?.face.label).toBe(
          "Calibri (Carlito)",
        );
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("fitting a long block in slices", () => {
  test(
    "measures one line in a slice that is already over",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        Array.from({ length: 10 }, () => ({
          family: "Carlito",
          text: SENTENCES[0],
          size: 12,
        })),
        { dpi: 150, blur: 0.5, noise: 6 },
        18,
      );
      try {
        const run = page.runs.find(
          (r) => isScanRun(r) && r.text.split("\n").length >= 6,
        )!;
        const state = scanEditOf(doc, run)!;
        expect(prefitScanRun(doc, page, run, performance.now() - 1)).toBe(
          false,
        );
        expect(state.inks.size).toBe(1);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("editing a skewed scan", () => {
  const SKEWED: ScanOptions = { dpi: 200, blur: 0.5, noise: 6, skew: 0.018 };
  const baselineOf = (doc: EditorDocument, ptr: number) =>
    readMatrix(doc.module, ptr)![5];

  test(
    "draws a replaced word on that word's own baseline",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SKEWED,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const june = words.find((w) => w.text.trim() === "June")!;
        const truth = baselineOf(doc, june.ptr);
        expect(truth - baselineOf(doc, words[0].ptr)).toBeGreaterThan(3);
        renderScanEdit(doc, page, run, state, run.text.replace("June", "Mary"));
        expect(state.textPtrs.length).toBeGreaterThan(0);
        for (const ptr of state.textPtrs)
          expect(Math.abs(baselineOf(doc, ptr) - truth)).toBeLessThan(0.6);
        const own = words.indexOf(june);
        expect(
          Math.abs(state.inks.get(`0:${own}:${own}`)!.baseline - truth),
        ).toBeLessThan(0.6);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "draws an inserted word on the line's baseline where it lands",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SKEWED,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const thirty = words.find((w) => w.text.trim() === "30")!;
        const june = words.find((w) => w.text.trim() === "June")!;
        const truth =
          (baselineOf(doc, thirty.ptr) + baselineOf(doc, june.ptr)) / 2;
        renderScanEdit(
          doc,
          page,
          run,
          state,
          run.text.replace("30 June", "30 late June"),
        );
        expect(state.textPtrs.length).toBeGreaterThan(0);
        for (const ptr of state.textPtrs)
          expect(Math.abs(baselineOf(doc, ptr) - truth)).toBeLessThan(0.8);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("editing light text on a dark fill", () => {
  test(
    "fits the face and redraws the edit light",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        { dpi: 200, blur: 0.5, noise: 6, reversed: true },
      );
      try {
        const run = page.runs.find(isScanRun)!;
        expect((await choicesFor(doc, page, run))[0]?.face.label).toBe(
          "Calibri (Carlito)",
        );
        const state = scanEditOf(doc, run)!;
        const jane = state.lines[0].words.find(
          (w) => w.text.trim() === "Jane",
        )!;
        renderScanEdit(doc, page, run, state, run.text.replace("Jane", "Mary"));
        const band = renderLuma(
          doc.module,
          page,
          {
            x: jane.x - 1,
            y: state.lines[0].baseline - 3,
            width: jane.right - jane.x + 2,
            height: 13,
          },
          0,
        )!;
        expect(band.data.filter((l) => l > 160).length).toBeGreaterThan(50);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "finds bold light capitals that fill most of a tight OCR box",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito Bold", text: "MEMO WHEN", size: 28 }],
        { dpi: 200, blur: 0.5, noise: 6, reversed: true },
        60,
      );
      try {
        const state = scanEditOf(doc, page.runs.find(isScanRun)!)!;
        const memo = state.lines[0].words[0];
        const baseline = state.lines[0].baseline;
        // As tight as OCR draws a heading's box: the caps and nothing else.
        const ink = measureScanInk(doc.module, page, {
          x0: memo.x,
          x1: memo.right,
          bottom: baseline,
          top: baseline + 28 * 0.62,
        });
        expect(ink).not.toBeNull();
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("matching scanned text in other scripts", () => {
  const SCAN: ScanOptions = { dpi: 200, blur: 0.6, noise: 8 };
  const russian: ScanLineSpec = {
    family: "DejaVu Sans",
    text: "Счёт 4471 для Ивана Петрова к оплате до 30 июня",
    size: 14,
    ocrFamily: "DejaVu Sans",
  };

  test(
    "picks a face that can draw Cyrillic and the edit survives a save",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan([russian], SCAN);
      try {
        const run = page.runs.find(isScanRun)!;
        const [top] = await choicesFor(doc, page, run);
        expect(top.face.label).toBe("DejaVu Sans");
        renderScanEdit(
          doc,
          page,
          run,
          scanEditOf(doc, run)!,
          run.text.replace("Ивана", "Марии"),
        );
        expect(await savedText(doc)).toContain("Марии");
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "picks the script's own face when the server has one",
    { timeout: 120_000 },
    async () => {
      const id = "a".repeat(64);
      const bytes = await readFile(
        path.join(FONT_DIR, "NotoSansJP-Regular.ttf"),
      );
      get.mockImplementation(async (url: string) =>
        url === SERVER_FONTS_URL
          ? {
              data: {
                families: [
                  {
                    family: "Noto Sans JP",
                    faces: [{ id, style: "Regular", weight: 400 }],
                  },
                ],
              },
            }
          : { data: new Uint8Array(bytes).buffer },
      );
      const text = "請求書 4471 六月 三十日 までに お支払い ください";
      await loadScriptScanFaces(scanScriptsOf(text));
      const { doc, page } = await buildScan(
        [{ family: "Noto Sans JP", text, size: 14, ocrFamily: "Noto Sans JP" }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        expect((await choicesFor(doc, page, run))[0]?.face.label).toBe(
          "Noto Sans JP",
        );
      } finally {
        doc.dispose();
        _resetScanFacesForTests();
        forgetServerFontList();
      }
    },
  );

  test("the bundled Chinese and Korean fonts can be matched", async () => {
    const chinese = await staticFace("Noto Sans SC", "NotoSansSC-Regular.ttf");
    const korean = await staticFace("Noto Sans KR", "NotoSansKR-Regular.ttf");
    expect(chinese && faceCovers(chinese, "华级们这说话东车书门关进")).toBe(
      true,
    );
    expect(korean && faceCovers(korean, "청구서 김민준 님 납부")).toBe(true);
  });

  test(
    "sizes caps-only Cyrillic and a Japanese line without digits by their own glyph height",
    { timeout: 120_000 },
    async () => {
      const japanese = await staticFace(
        "Noto Sans JP",
        "NotoSansJP-Regular.ttf",
      );
      _setBundledScanFacesForTests([...bundled, japanese!]);
      const lines: ScanLineSpec[] = [
        {
          family: "DejaVu Sans",
          text: "СЧЕТ НА ОПЛАТУ ДЛЯ ИВАНА ПЕТРОВА",
          size: 14,
          ocrFamily: "DejaVu Sans",
        },
        {
          family: "Noto Sans JP",
          text: "請求書 六月 三十日 までに お支払い ください",
          size: 14,
          ocrFamily: "Noto Sans JP",
        },
      ];
      const { doc, page } = await buildScan(lines, SCAN);
      try {
        for (const spec of lines) {
          const run = page.runs.find(
            (r) => isScanRun(r) && r.text.startsWith(spec.text.slice(0, 3)),
          )!;
          await choicesFor(doc, page, run);
          const size = scanEditOf(doc, run)!.block!.style.fontSize;
          expect(Math.abs(size / spec.size - 1)).toBeLessThan(0.1);
        }
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "offers nothing it cannot draw and leaves the scan alone when an edit cannot be drawn",
    { timeout: 120_000 },
    async () => {
      await staticFace("Noto Sans KR", "NotoSansKR-Regular.ttf");
      resetDroppedBase14Chars();
      const { doc, page } = await buildScan(
        [
          {
            family: "Noto Sans KR",
            text: "청구서 4471 김민준 님 6월 30일까지 납부",
            size: 14,
            ocrFamily: "Noto Sans KR",
          },
        ],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        expect(await choicesFor(doc, page, run)).toEqual([]);
        const line = scanEditOf(doc, run)!.lines[0];
        const region = {
          x: 20,
          y: line.baseline - 6,
          width: 500,
          height: line.height + 8,
        };
        const before = renderLuma(doc.module, page, region, 0)!.data;
        renderScanEdit(
          doc,
          page,
          run,
          scanEditOf(doc, run)!,
          run.text.replace("김민준", "이서연"),
        );
        expect(getDroppedBase14Chars()).toEqual(
          expect.arrayContaining(["이", "서", "연"]),
        );
        expect(renderLuma(doc.module, page, region, 0)!.data).toEqual(before);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "refits a block no face could draw once a face for it arrives",
    { timeout: 120_000 },
    async () => {
      const japanese = await staticFace(
        "Noto Sans JP",
        "NotoSansJP-Regular.ttf",
      );
      const text = "請求書 六月 三十日 までに お支払い ください";
      const { doc, page } = await buildScan(
        [{ family: "Noto Sans JP", text, size: 14, ocrFamily: "Noto Sans JP" }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        expect(await choicesFor(doc, page, run)).toEqual([]);
        expect(scanRunNeedsFit(doc, run)).toBe(false);
        _setBundledScanFacesForTests([...bundled, japanese!]);
        expect(scanRunNeedsFit(doc, run)).toBe(true);
        const state = scanEditOf(doc, run)!;
        renderScanEdit(doc, page, run, state, run.text.replace("六月", "七月"));
        expect(state.block?.ranked[0]?.face.label).toBe("Noto Sans JP");
        expect(drawnFontNames(doc, state.textPtrs)).toEqual([
          expect.stringMatching(/^NotoSansJP/),
        ]);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("drawing typed words from the scan's own letters", () => {
  const SCAN: ScanOptions = { dpi: 200, blur: 0.5, noise: 6 };
  const spec: ScanLineSpec = {
    family: "DejaVu Sans",
    text: "Invoice 4471 for Jane Example is due on 30 June",
    size: 12,
  };

  test(
    "looks more like the scan than the best-fitting font does",
    { timeout: 60_000 },
    async () => {
      _setBundledScanFacesForTests(
        bundled.filter((f) => f.family !== spec.family),
      );
      const { doc, page } = await buildScan([spec], SCAN);
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const words = state.lines[0].words;
        const jane = words.find((w) => w.text.trim() === "Jane")!;
        const june = words.find((w) => w.text.trim() === "June")!;
        const baseline = state.lines[0].baseline;
        const width = jane.right - jane.x + 3;
        const scanned = inkProfile(page, doc, jane.x - 2, width, baseline);
        const [best] = await choicesFor(doc, page, run);
        const retyped = () => {
          renderScanEdit(
            doc,
            page,
            run,
            state,
            run.text.replace("June", "Jane"),
          );
          return likeness(
            scanned,
            inkProfile(page, doc, june.x - 2, width, baseline),
          );
        };
        const fromScan = retyped();
        expect(state.typedFromScan).toBe(true);
        const measuredAlone = (text: string) => {
          const i = words.findIndex((w) => w.text.trim() === text);
          return state.inks.has(`0:${i}:${i}`);
        };
        expect(["4471", "for", "is"].filter(measuredAlone)).toEqual([]);
        state.override.style = best.style;
        const fromFont = retyped();
        expect(state.typedFromScan).toBe(false);
        expect(fromScan).toBeGreaterThan(0.75);
        expect(fromScan).toBeGreaterThan(fromFont + 0.2);
      } finally {
        doc.dispose();
      }
    },
  );
});

describe("edits that need no font, and text no font can draw", () => {
  const SCAN: ScanOptions = { dpi: 200, blur: 0.5, noise: 6 };

  test(
    "deletes words from a block no font can draw, and a refused edit leaves the deletion as it was",
    { timeout: 120_000 },
    async () => {
      await staticFace("Noto Sans KR", "NotoSansKR-Regular.ttf");
      const { doc, page } = await buildScan(
        [
          {
            family: "Noto Sans KR",
            text: "청구서 4471 김민준 님 6월 30일까지 납부",
            size: 14,
            ocrFamily: "Noto Sans KR",
          },
        ],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const original = run.text;
        const line = state.lines[0];
        const region = {
          x: 20,
          y: line.baseline - 6,
          width: 500,
          height: line.height + 8,
        };
        expect(scanTypingDropped(run)).toBe(true);
        const deleted = original.replace("김민준 ", "");
        expect(renderScanEdit(doc, page, run, state, deleted)).toBe(true);
        expect(run.text).toBe(deleted);
        expect(state.lifted.size).toBeGreaterThan(0);
        expect(scanRunNeedsFit(doc, run)).toBe(true);
        const afterDelete = renderLuma(doc.module, page, region, 0)!.data;
        const leaves = [...run.paragraphLeafPtrs];

        expect(
          renderScanEdit(
            doc,
            page,
            run,
            state,
            deleted.replace("님", "이서연"),
          ),
        ).toBe(false);
        expect(run.text).toBe(deleted);
        expect(run.paragraphLeafPtrs).toEqual(leaves);
        expect(renderLuma(doc.module, page, region, 0)!.data).toEqual(
          afterDelete,
        );

        expect(renderScanEdit(doc, page, run, state, original)).toBe(true);
        expect(state.lifted.size).toBe(0);
        expect(await savedText(doc)).toContain("김민준");
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "refuses typed Hebrew in a block whose face covers it, rather than drawing it backwards",
    { timeout: 120_000 },
    async () => {
      resetDroppedBase14Chars();
      const { doc, page } = await buildScan(
        [{ family: "DejaVu Sans", text: SENTENCES[0], size: 12 }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        expect(scanTypingDropped(run)).toBe(false);
        expect(
          renderScanEdit(
            doc,
            page,
            run,
            state,
            run.text.replace("Jane", "שרה"),
          ),
        ).toBe(false);
        expect(state.created).toEqual([]);
        expect(getDroppedBase14Chars()).toEqual(
          expect.arrayContaining(["ש", "ר", "ה"]),
        );
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "keeps a word's scan pixels when its replacement is in a script the block's font cannot draw",
    { timeout: 120_000 },
    async () => {
      resetDroppedBase14Chars();
      _setBundledScanFacesForTests([]);
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const line = state.lines[0];
        const jane = line.words.find((w) => w.text.trim() === "Jane")!;
        const band = {
          x: jane.x - 1,
          y: line.baseline - 3,
          width: jane.right - jane.x + 2,
          height: 13,
        };
        const before = renderLuma(doc.module, page, band, 0)!.data;
        renderScanEdit(doc, page, run, state, run.text.replace("Jane", "Иван"));
        const after = renderLuma(doc.module, page, band, 0)!.data;
        let changed = 0;
        for (let i = 0; i < before.length; i++)
          if (Math.abs(before[i] - after[i]) > 40) changed++;
        expect(changed).toBeLessThan(10);
        expect(getDroppedBase14Chars()).toEqual(
          expect.arrayContaining(["И", "в"]),
        );
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "keeps the pixels of every word one undrawable replacement stands for",
    { timeout: 120_000 },
    async () => {
      _setBundledScanFacesForTests([]);
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const line = state.lines[0];
        const jane = line.words.find((w) => w.text.trim() === "Jane")!;
        const is = line.words.find((w) => w.text.trim() === "is")!;
        const band = {
          x: jane.x - 1,
          y: line.baseline - 3,
          width: is.right - jane.x + 2,
          height: 13,
        };
        const before = renderLuma(doc.module, page, band, 0)!.data;
        renderScanEdit(
          doc,
          page,
          run,
          state,
          run.text.replace("Jane Example", "Иван"),
        );
        const after = renderLuma(doc.module, page, band, 0)!.data;
        let changed = 0;
        for (let i = 0; i < before.length; i++)
          if (Math.abs(before[i] - after[i]) > 40) changed++;
        expect(changed).toBeLessThan(10);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "draws typing in a face that covers it when the scan is too faint to fit one",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const blank = emitFillRect(
          doc.module,
          page,
          { x: 0, y: 0, width: page.width, height: page.height },
          { r: 255, g: 255, b: 255 },
          0,
        );
        expect(blank).not.toBe(0);
        expect(
          renderScanEdit(
            doc,
            page,
            run,
            state,
            run.text.replace("Jane", "Иван"),
          ),
        ).toBe(true);
        expect(state.block).toBeNull();
        expect(state.textPtrs.length).toBeGreaterThan(0);
        expect(drawnFontNames(doc, state.textPtrs)).not.toContain("Helvetica");
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "keeps the spaces between words whose hidden copies were redrawn",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
        SCAN,
      );
      try {
        const run = page.runs.find(isScanRun)!;
        const state = scanEditOf(doc, run)!;
        const original = run.text;
        renderScanEdit(
          doc,
          page,
          run,
          state,
          original
            .replace("Invoice", "Invoices issued")
            .replace("Jane", "Mary"),
        );
        const edited = await savedText(doc);
        expect(edited).toContain("issued 4471 for Mary Example is due");
        renderScanEdit(doc, page, run, state, original);
        expect(await savedText(doc)).toContain(SENTENCES[0]);
      } finally {
        doc.dispose();
      }
    },
  );

  test(
    "fits a block on the scan alone after a deletion has covered words",
    { timeout: 120_000 },
    async () => {
      const fitAfter = async (deleteFirst: boolean) => {
        const { doc, page } = await buildScan(
          [{ family: "Carlito", text: SENTENCES[0], size: 12 }],
          SCAN,
        );
        try {
          const run = page.runs.find(isScanRun)!;
          const state = scanEditOf(doc, run)!;
          const deleted = run.text.replace("Invoice ", "");
          if (deleteFirst) {
            expect(renderScanEdit(doc, page, run, state, deleted)).toBe(true);
            expect(state.created.length).toBeGreaterThan(0);
            expect(state.block).toBeUndefined();
          }
          const size = scanDrawnSize(doc, page, run);
          state.block = undefined;
          while (!prefitScanRun(doc, page, run, Infinity));
          const style = state.block!.style;
          return {
            size: size?.toFixed(2),
            family: style.family,
            fontSize: style.fontSize.toFixed(2),
          };
        } finally {
          doc.dispose();
        }
      };
      expect(await fitAfter(true)).toEqual(await fitAfter(false));
    },
  );
});

// A blank scan: drawn behind the OCR text, so it is read as a scan, with no ink on it.
const PAPER = "q 1 g 0 0 612 792 re f Q";

describe("reading scanned words inside a form", () => {
  test("puts each word on its baseline on the page, not in the form", async () => {
    const form =
      "BT /F1 12 Tf 3 Tr 1 0 0 1 50 100 Tm (Hello) Tj 1 0 0 1 82 100.5 Tm (world) Tj ET";
    const bytes = buildClassicPdf(
      [
        { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
        { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
        {
          num: 3,
          body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Fx 6 0 R >> >> /Contents 4 0 R >>",
        },
        {
          num: 4,
          body: streamBody("", `${PAPER} q 1 0 0 1 0 300 cm /Fx Do Q`),
        },
        {
          num: 5,
          body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        },
        {
          num: 6,
          body: streamBody(
            "/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >>",
            form,
          ),
        },
      ],
      1,
    );
    const doc = await EditorDocument.open(bytes);
    try {
      const page = doc.page(0);
      PdfiumTextReader.populate(doc, page);
      const run = page.runs.find(isScanRun)!;
      expect(run.containerPtr).not.toBe(0);
      const state = scanEditOf(doc, run)!;
      expect(
        state.lines.flatMap((l) => l.words.map((w) => w.baseline)),
      ).toEqual([400, 400.5]);
    } finally {
      doc.dispose();
    }
  });
});

describe("scanned text whose OCR words do not line up with the scan", () => {
  const ocrPage = async (scale: number) => {
    const bytes = buildClassicPdf(
      [
        { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
        { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
        {
          num: 3,
          body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        },
        {
          num: 4,
          body: streamBody(
            "",
            `${PAPER} BT /F1 12 Tf 3 Tr ${scale} Tz 1 0 0 1 50 700 Tm (Invoice for Jane Example) Tj ET`,
          ),
        },
        {
          num: 5,
          body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        },
      ],
      1,
    );
    const doc = await EditorDocument.open(bytes);
    const page = doc.page(0);
    PdfiumTextReader.populate(doc, page);
    return { doc, page, run: page.runs.find(isScanRun)! };
  };

  test("flags the block so the inspector can say it cannot be edited", async () => {
    const plausible = await ocrPage(100);
    const squeezed = await ocrPage(5);
    try {
      expect(scanBlockMisaligned(plausible.doc, plausible.run)).toBe(false);
      expect(scanBlockMisaligned(squeezed.doc, squeezed.run)).toBe(true);
      new DeleteObjectCommand({
        pageIndex: 0,
        runId: squeezed.run.id,
      }).apply(squeezed.doc);
      expect(squeezed.page.findRun(squeezed.run.id)).toBe(squeezed.run);
    } finally {
      plausible.doc.dispose();
      squeezed.doc.dispose();
    }
  });
});

describe("scanned text whose OCR layer sits off the scanned words", () => {
  // One line has too few words for the page-wide check, so the block's own guard is left to act.
  const scan = (ocrShift: number, texts = SENTENCES.slice(0, 1)) =>
    buildScan(
      texts.map((text) => ({ family: "Helvetica", text, size: 12 })),
      { dpi: 150, blur: 0.5, noise: 4, ocrShift },
    );

  test("sets a page's OCR text aside when it misses the scan, as if the page were never read", async () => {
    const { doc, page } = await scan(-14, SENTENCES);
    try {
      expect(page.misreadOcr).toBe(true);
      expect(page.runs.some(isScanRun)).toBe(false);
    } finally {
      doc.dispose();
    }
  });

  test("keeps a page's OCR text when it sits on the scan", async () => {
    const { doc, page } = await scan(0, SENTENCES);
    try {
      expect(page.misreadOcr).toBe(false);
      expect(page.runs.some(isScanRun)).toBe(true);
    } finally {
      doc.dispose();
    }
  });

  test("refuses the edit when no ink sits under the OCR words but sits beside them", async () => {
    const { doc, page } = await scan(-14);
    try {
      const run = page.runs.find(isScanRun)!;
      expect(scanBlockOffInk(doc, run)).toBe(true);
      const state = scanEditOf(doc, run)!;
      const before = state.created.length;
      expect(renderScanEdit(doc, page, run, state, `${run.text} extra`)).toBe(
        false,
      );
      expect(state.created.length).toBe(before);
    } finally {
      doc.dispose();
    }
  });

  test("leaves the picked font unapplied when the block cannot be redrawn", async () => {
    const { doc, page } = await scan(-14);
    try {
      const run = page.runs.find(isScanRun)!;
      const state = scanEditOf(doc, run)!;
      const before = state.override;
      new SetScanStyleCommand({
        pageIndex: 0,
        runId: run.id,
        choice: {
          face: COURIER,
          style: {
            family: COURIER.family,
            fontSize: 12,
            stretch: 1,
            ink: { r: 0, g: 0, b: 0, a: 255 },
            weight: 0,
            hollow: 0,
            softness: 0,
          },
          score: 1,
        },
      }).apply(doc);
      expect(state.override).toBe(before);
      expect(preferredScanFace(doc)).toBeNull();
    } finally {
      doc.dispose();
    }
  });

  test("leaves a scan whose OCR words sit on the ink editable", async () => {
    const { doc, page } = await scan(0);
    try {
      const run = page.runs.find(isScanRun)!;
      expect(scanBlockOffInk(doc, run)).toBe(false);
    } finally {
      doc.dispose();
    }
  });

  test("does not blame the OCR layer when the page has no ink at all", async () => {
    const bytes = buildClassicPdf(
      [
        { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
        { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
        {
          num: 3,
          body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        },
        {
          num: 4,
          body: streamBody(
            "",
            `${PAPER} BT /F1 12 Tf 3 Tr 1 0 0 1 50 700 Tm (Invoice for Jane Example) Tj ET`,
          ),
        },
        {
          num: 5,
          body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        },
      ],
      1,
    );
    const doc = await EditorDocument.open(bytes);
    try {
      const page = doc.page(0);
      PdfiumTextReader.populate(doc, page);
      expect(scanBlockOffInk(doc, page.runs.find(isScanRun)!)).toBe(false);
    } finally {
      doc.dispose();
    }
  });
});
