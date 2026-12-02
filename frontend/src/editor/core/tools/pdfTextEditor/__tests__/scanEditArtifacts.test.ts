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
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import {
  isScanRun,
  prefitScanRun,
} from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import {
  ARTIFACT_TAG,
  readTagMarks,
} from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  _resetScanFacesForTests,
  _setBundledScanFacesForTests,
  type Face,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import {
  buildScan,
  readBundledFaces,
} from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

const FPDF_PAGEOBJ_PATH = 2;
const FPDF_PAGEOBJ_IMAGE = 3;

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

function pageObjects(doc: EditorDocument, page: Page) {
  const m = doc.module;
  const count = m.FPDFPage_CountObjects(page.pagePtr);
  return Array.from({ length: count }, (_, i) => {
    const ptr = m.FPDFPage_GetObject(page.pagePtr, i);
    return { ptr, type: m.FPDFPageObj_GetType(ptr) };
  });
}

const isArtifact = (doc: EditorDocument, ptr: number) =>
  readTagMarks(doc.module, ptr).some(
    (tag) => tag.name === ARTIFACT_TAG && tag.mcid === null,
  );

describe("replacing a word on a scan", () => {
  test(
    "draws its word pictures and covers as artifacts, which Auto-tag leaves alone",
    { timeout: 120_000 },
    async () => {
      const { doc, page } = await buildScan(
        [
          {
            family: "Carlito",
            text: "Reason: right knee, the quick brown fox jumps over a lazy dog",
            size: 12,
          },
        ],
        { dpi: 200, blur: 0.5, noise: 6 },
        260,
      );
      const store = new EditorStore();
      stores.push(store);
      await store.setDocument(doc);
      const run = page.runs.find(isScanRun)!;
      expect(run.text).toContain("right");
      while (!prefitScanRun(doc, page, run, performance.now() + 50))
        await new Promise((resolve) => setTimeout(resolve, 0));

      const before = new Set(pageObjects(doc, page).map((o) => o.ptr));
      store.dispatch(
        new EditTextCommand({
          pageIndex: 0,
          runId: run.id,
          nextText: run.text.replace("right", "left"),
        }),
      );
      const drawn = pageObjects(doc, page).filter(
        (o) =>
          !before.has(o.ptr) &&
          (o.type === FPDF_PAGEOBJ_IMAGE || o.type === FPDF_PAGEOBJ_PATH),
      );
      expect(drawn.some((o) => o.type === FPDF_PAGEOBJ_IMAGE)).toBe(true);
      for (const o of drawn) expect(isArtifact(doc, o.ptr)).toBe(true);

      store.dispatch(new TagPageContentCommand({ pageIndex: 0 }));
      for (const o of drawn) {
        expect(isArtifact(doc, o.ptr)).toBe(true);
        expect(
          readTagMarks(doc.module, o.ptr).some((tag) => tag.mcid !== null),
        ).toBe(false);
      }
    },
  );
});
