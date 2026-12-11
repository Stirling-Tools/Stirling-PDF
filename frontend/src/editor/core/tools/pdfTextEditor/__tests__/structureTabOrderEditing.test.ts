import { Blob as NodeBlob } from "node:buffer";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { SetStructureTabOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetStructureTabOrderCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { buildClassicPdf } from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const FIXTURES = path.join(import.meta.dirname, "../../../tests/test-fixtures");

const opened: EditorDocument[] = [];

async function open(
  bytes: Uint8Array,
  password?: string,
): Promise<EditorDocument> {
  const doc = await EditorDocument.open(bytes, password);
  opened.push(doc);
  return doc;
}

async function saved(doc: EditorDocument): Promise<EditorDocument> {
  const blob = await exportToBlob(doc);
  return open(new Uint8Array(await blob.arrayBuffer()));
}

/** Two pages, neither with /Tabs. */
function untabbedPdf(): Uint8Array {
  const page = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>";
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>" },
      { num: 3, body: page },
      { num: 4, body: page },
    ],
    1,
  );
}

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
    ),
  );
  // The saved bytes do not survive jsdom's Blob, so the saved file would not reopen.
  vi.stubGlobal("Blob", NodeBlob);
});

afterEach(() => {
  while (opened.length) opened.pop()!.dispose();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("the structure tab order", () => {
  test("is saved on every page, read back, and undone", async () => {
    const doc = await open(untabbedPdf());
    expect(doc.canSetStructureTabOrder()).toBe(true);
    expect(doc.tabOrderFollowsStructure()).toBe(false);

    const history = new HistoryStack();
    history.execute(new SetStructureTabOrderCommand(), doc);
    expect(doc.tabOrderFollowsStructure()).toBe(true);

    const reopened = await saved(doc);
    expect(reopened.tabOrderFollowsStructure()).toBe(true);
    expect(reopened.structureTabOrderChanged()).toBe(false);

    history.undo(doc);
    expect(doc.structureTabOrderChanged()).toBe(false);
    expect(doc.tabOrderFollowsStructure()).toBe(false);
  });

  test("is saved as it stood when the save began, though undone during it", async () => {
    const doc = await open(untabbedPdf());
    const history = new HistoryStack();
    history.execute(new SetStructureTabOrderCommand(), doc);

    const exporting = exportToBlob(doc);
    history.undo(doc);
    const blob = await exporting;
    const reopened = await open(new Uint8Array(await blob.arrayBuffer()));
    expect(reopened.tabOrderFollowsStructure()).toBe(true);
  });

  test("is no edit when every page already tabs in structure order", async () => {
    const tabbed = await open(untabbedPdf());
    new HistoryStack().execute(new SetStructureTabOrderCommand(), tabbed);
    const doc = await saved(tabbed);

    new HistoryStack().execute(new SetStructureTabOrderCommand(), doc);
    expect(doc.structureTabOrderChanged()).toBe(false);
  });

  test("cannot be set on an encrypted file", async () => {
    const doc = await open(
      new Uint8Array(
        await readFile(path.join(FIXTURES, "encrypted-links.pdf")),
      ),
      "annotation-test",
    );
    expect(doc.canSetStructureTabOrder()).toBe(false);
    expect(() =>
      new HistoryStack().execute(new SetStructureTabOrderCommand(), doc),
    ).toThrow();
    expect(doc.structureTabOrderChanged()).toBe(false);
  });
});
