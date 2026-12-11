// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { EditTextCommand } from "@editor/tools/pdfTextEditor/commands/EditTextCommand";
import {
  drawnBlockStyle,
  isScanRun,
  prefitScanRun,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  _resetScanFacesForTests,
  _setBundledScanFacesForTests,
  type Face,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import {
  PAGE_W,
  buildScan,
  readBundledFaces,
  type ScanOptions,
} from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";
import { rasterFirstPage } from "@editor/tools/pdfTextEditor/__tests__/pageRaster";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

class TestImageData {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}

let bundled: Face[] = [];
const stores: EditorStore[] = [];

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal("ImageData", TestImageData);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
    ),
  );
  bundled = await readBundledFaces();
});

beforeEach(() => _setBundledScanFacesForTests(bundled));

afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
});

afterAll(() => {
  _resetScanFacesForTests();
  vi.unstubAllGlobals();
});

const TEXT = "Signed for the buyer by CONFIDENTIAL on the first of June";
const SCAN: ScanOptions = { dpi: 200, blur: 0.5, noise: 6 };

async function openScan(redact?: Record<string, string>) {
  const { doc, page } = await buildScan(
    [{ family: "Carlito", text: TEXT, size: 12 }],
    { ...SCAN, redact },
    120,
  );
  const store = new EditorStore();
  stores.push(store);
  await store.setDocument(doc);
  const run = page.runs.find(isScanRun)!;
  while (!prefitScanRun(doc, page, run, performance.now() + 50))
    await new Promise((resolve) => setTimeout(resolve, 0));
  return { doc, page, store, run };
}

function darkPixels(doc: EditorDocument, page: Page): number {
  const width = PAGE_W * 2;
  const height = Math.round(page.height * 2);
  const raster = rasterFirstPage(doc, width, height, false);
  const stride = raster.length / height;
  let dark = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (raster[y * stride + x * 4 + 1] < 80) dark++;
  return dark;
}

describe("a scan with a word blacked out and read by OCR as junk", () => {
  test(
    "fits the same face, size and weight as the scan without the box",
    { timeout: 120_000 },
    async () => {
      const plain = await openScan();
      const redacted = await openScan({ CONFIDENTIAL: "7/7" });
      expect(redacted.run.text).toContain("7/7");
      const want = drawnBlockStyle(plain.doc, plain.run.scanEdit!)!;
      const got = drawnBlockStyle(redacted.doc, redacted.run.scanEdit!)!;
      expect(got.family).toBe(want.family);
      expect(got.weight).toBe(want.weight);
      // Fitted on fewer words than the plain scan, so within a few percent.
      expect(Math.abs(got.fontSize / want.fontSize - 1)).toBeLessThan(0.04);
    },
  );

  test(
    "keeps the next line below it rather than reading it as a subscript of the stretched junk",
    { timeout: 120_000 },
    async () => {
      const { page } = await buildScan(
        [
          {
            family: "Carlito",
            text: "The fields have been selected to CONFIDENTIAL as possible",
            size: 12,
          },
          { family: "Carlito", text: "entry fields.", size: 12 },
        ],
        { ...SCAN, redact: { CONFIDENTIAL: "7/7" } },
        16,
      );
      const text = page.runs.map((run) => run.text).join("\n");
      expect(text).toMatch(/^The fields have been selected to 7\/7/);
      expect(text).toMatch(/as possible\s*\nentry fields\.$/);
    },
  );

  test(
    "keeps the box whole when an edit before it moves it along",
    { timeout: 120_000 },
    async () => {
      // Wide junk, as narrow junk with no trailing space (unlike OCRmyPDF's) merges with the next word.
      const { doc, page, store, run } = await openScan({
        CONFIDENTIAL: "7/7/7/7/7/7",
      });
      const before = darkPixels(doc, page);
      store.dispatch(
        new EditTextCommand({
          pageIndex: 0,
          runId: run.id,
          nextText: run.text.replace("buyer", "purchaser"),
        }),
      );
      expect(run.text).toContain("purchaser");
      // Covering the box with paper, or drawing OCR's "7/7" in its place, loses most of its ink.
      expect(darkPixels(doc, page)).toBeGreaterThan(before * 0.95);
    },
  );

  test(
    "keeps a line whose box OCR read as junk at its two edges as one line, and moves the box whole",
    { timeout: 120_000 },
    async () => {
      const { doc, page, store, run } = await openScan({
        CONFIDENTIAL: "7/7 7/7",
      });
      expect(page.runs.filter(isScanRun)).toHaveLength(1);
      expect(run.text).toMatch(/by\s+7\/7\s+7\/7\s+on the first of June/);
      const before = darkPixels(doc, page);
      store.dispatch(
        new EditTextCommand({
          pageIndex: 0,
          runId: run.id,
          nextText: run.text.replace("buyer", "purchaser"),
        }),
      );
      expect(run.text).toContain("purchaser");
      expect(darkPixels(doc, page)).toBeGreaterThan(before * 0.95);
    },
  );
});
