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
import { SetDocumentTitleCommand } from "@editor/tools/pdfTextEditor/commands/SetDocumentTitleCommand";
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

async function fixture(name: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path.join(FIXTURES, name)));
}

async function saved(doc: EditorDocument): Promise<EditorDocument> {
  const blob = await exportToBlob(doc);
  return open(new Uint8Array(await blob.arrayBuffer()));
}

/** A file whose Info dictionary has the title, with neither an XMP title nor DisplayDocTitle. */
function infoTitledPdf(title: string): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
      },
      { num: 4, body: `<< /Title (${title}) >>` },
    ],
    1,
    " /Info 4 0 R",
  );
}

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
  // jsdom's Blob cannot stream, so the fixture's object stream would not inflate.
  vi.stubGlobal("Blob", NodeBlob);
});

afterEach(() => {
  while (opened.length) opened.pop()!.dispose();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("the document title", () => {
  test("is saved with readers told to show it, read back, and undone", async () => {
    const doc = await open(await fixture("tagged-sample.pdf"));
    expect(doc.canSetDocumentTitle()).toBe(true);
    const original = doc.documentTitle();

    const history = new HistoryStack();
    history.execute(new SetDocumentTitleCommand("Quarterly results"), doc);
    expect(doc.documentTitle()).toBe("Quarterly results");
    expect(doc.documentTitleComplete()).toBe(true);

    const reopened = await saved(doc);
    expect(reopened.documentTitle()).toBe("Quarterly results");
    expect(reopened.documentTitleComplete()).toBe(true);

    history.undo(doc);
    expect(doc.documentTitleEdit()).toBeUndefined();
    expect(doc.documentTitle()).toBe(original);
  });

  test("is no edit when the file already carries it everywhere", async () => {
    const titled = await open(await fixture("tagged-sample.pdf"));
    new HistoryStack().execute(new SetDocumentTitleCommand("Results"), titled);
    const doc = await saved(titled);

    new HistoryStack().execute(new SetDocumentTitleCommand("Results"), doc);
    expect(doc.documentTitleEdit()).toBeUndefined();
  });

  test("is written again when the file has it only in its Info dictionary", async () => {
    const doc = await open(infoTitledPdf("Shown"));
    expect(doc.documentTitle()).toBe("Shown");
    expect(doc.documentTitleComplete()).toBe(false);

    new HistoryStack().execute(new SetDocumentTitleCommand("Shown"), doc);
    expect(doc.documentTitleEdit()).toBe("Shown");
    expect((await saved(doc)).documentTitleComplete()).toBe(true);
  });

  test("cannot be set on an encrypted file", async () => {
    const doc = await open(
      await fixture("encrypted-links.pdf"),
      "annotation-test",
    );
    expect(doc.canSetDocumentTitle()).toBe(false);
    expect(() =>
      new HistoryStack().execute(new SetDocumentTitleCommand("Locked"), doc),
    ).toThrow();
    expect(doc.documentTitleEdit()).toBeUndefined();
  });
});
