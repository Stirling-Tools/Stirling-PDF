// @vitest-environment node
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { GroupBlocksCommand } from "@editor/tools/pdfTextEditor/commands/GroupBlocksCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  buildClassicPdf,
  figureAndTablePdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const DOCUMENT = 8;
const ENTRIES = ["Introduction", "Methods", "Results"];

/**
 * A contents page: an H1, three entry Ps (MCIDs 1 to 3), an untagged entry,
 * then a P of body text (MCID 4).
 */
function contentsPdf(): Uint8Array {
  const text = (tag: string, mcid: number, y: number, words: string) =>
    `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
  const element = (num: number, type: string, mcid: number) => ({
    num,
    body: `<< /Type /StructElem /S /${type} /P ${DOCUMENT} 0 R /Pg 3 0 R /K ${mcid} >>`,
  });
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          text("H1", 0, 720, "Contents") +
            text("P", 1, 690, "Introduction 1") +
            text("P", 2, 670, "Methods 4") +
            text("P", 3, 650, "Results 9") +
            "BT /F1 12 Tf 72 630 Td (Appendix 12) Tj ET\n" +
            text("P", 4, 500, "This report covers the year."),
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R]] >> /ParentTreeNextKey 1 >>",
      },
      {
        num: DOCUMENT,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R 10 0 R 11 0 R 12 0 R 13 0 R] >>",
      },
      element(9, "H1", 0),
      element(10, "P", 1),
      element(11, "P", 2),
      element(12, "P", 3),
      element(13, "P", 4),
    ],
    1,
  );
}

const opened: EditorDocument[] = [];

async function open(bytes: Uint8Array): Promise<EditorDocument> {
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  return doc;
}

async function saved(doc: EditorDocument): Promise<RawPdf> {
  const blob = await exportToBlob(doc);
  return (await RawPdf.parse(new Uint8Array(await blob.arrayBuffer())))!;
}

function runWith(doc: EditorDocument, text: string) {
  const run = doc.page(0).runs.find((r) => r.text.includes(text));
  if (!run) throw new Error(`no run with "${text}"`);
  return run;
}

function contents(texts: readonly string[], doc: EditorDocument) {
  return new GroupBlocksCommand({
    type: "TOC",
    runs: texts.map((text) => ({ pageIndex: 0, runId: runWith(doc, text).id })),
  });
}

/** An element's kids: an MCID as its number, a child element as its /S. */
function kidsOf(pdf: RawPdf, num: number): string[] {
  return kidNums(pdf, num).map((kid) =>
    typeof kid === "number"
      ? `/${pdf.dictName(pdf.objectBody(kid)!, "S")}`
      : kid,
  );
}

function kidNums(pdf: RawPdf, num: number): (number | string)[] {
  return elementKids(pdf, pdf.objectBody(num)!)!.map(
    (kid) => referencedObject(kid) ?? kid,
  );
}

/** The saved TOC's entries, each as the kids of the P its TOCI holds. */
function entries(pdf: RawPdf): string[][] {
  const toc = kidNums(pdf, DOCUMENT).find(
    (kid): kid is number =>
      typeof kid === "number" &&
      pdf.dictName(pdf.objectBody(kid)!, "S") === "TOC",
  );
  if (toc === undefined) throw new Error("no TOC");
  return kidNums(pdf, toc).map((item) => {
    const body = pdf.objectBody(item as number)!;
    expect(pdf.dictName(body, "S")).toBe("TOCI");
    expect(pdf.dictRef(body, "P")).toBe(toc);
    const [paragraph] = kidNums(pdf, item as number) as number[];
    expect(pdf.dictRef(pdf.objectBody(paragraph)!, "P")).toBe(item);
    return kidsOf(pdf, paragraph);
  });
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
});

afterEach(() => {
  while (opened.length) opened.pop()!.dispose();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("grouping paragraphs as a table of contents", () => {
  test("wraps them in a TOC where the first stood, each in a TOCI", async () => {
    const doc = await open(contentsPdf());
    new HistoryStack().execute(contents(ENTRIES, doc), doc);
    const mcid = runWith(doc, "Methods").snapshot().mcid!;
    expect(doc.groupOf(0, mcid)).toMatchObject({ type: "TOC" });

    const pdf = await saved(doc);
    expect(kidsOf(pdf, DOCUMENT)).toEqual(["/H1", "/TOC", "/P"]);
    expect(entries(pdf)).toEqual([["1"], ["2"], ["3"]]);
  });

  test("reads the entries in the order the page shows them, whatever order they were picked in", async () => {
    const doc = await open(contentsPdf());
    new HistoryStack().execute(contents([...ENTRIES].reverse(), doc), doc);
    expect(entries(await saved(doc))).toEqual([["1"], ["2"], ["3"]]);
  });

  test("tags untagged entries and groups them in one step", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    const appendix = runWith(doc, "Appendix");
    history.execute(
      new CompositeCommand([
        new TagTextCommand({ pageIndex: 0, runId: appendix.id, as: "P" }),
        contents([...ENTRIES, "Appendix"], doc),
      ]),
      doc,
    );
    const added = String(doc.page(0).findRun(appendix.id)!.snapshot().mcid);

    const pdf = await saved(doc);
    expect(kidsOf(pdf, DOCUMENT)).toEqual(["/H1", "/TOC", "/P"]);
    expect(entries(pdf)).toEqual([["1"], ["2"], ["3"], [added]]);

    history.undo(doc);
    expect(doc.page(0).findRun(appendix.id)!.snapshot().mcid).toBeUndefined();
    expect(doc.structureEdits()).toEqual([]);
  });

  test("undo leaves the paragraphs where they stand", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(ENTRIES, doc), doc);
    history.undo(doc);
    expect(doc.groupOf(0, runWith(doc, "Methods").snapshot().mcid!)).toBeNull();
    expect(doc.structureEdits()).toEqual([]);

    history.redo(doc);
    expect(entries(await saved(doc))).toHaveLength(3);
  });

  test("leaves out an entry since made decorative", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(ENTRIES, doc), doc);
    history.execute(
      new SetDecorativeCommand({
        pageIndex: 0,
        mcid: runWith(doc, "Methods").snapshot().mcid!,
        decorative: true,
      }),
      doc,
    );

    const pdf = await saved(doc);
    expect(kidsOf(pdf, DOCUMENT)).toEqual(["/H1", "/TOC", "/P"]);
    expect(entries(pdf)).toEqual([["1"], ["3"]]);
  });
});

describe("blocks that can't be grouped", () => {
  test("refuses a heading and a block already in a group, changing nothing", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    expect(() =>
      history.execute(contents(["Contents", "Introduction"], doc), doc),
    ).toThrow();
    expect(doc.structureEdits()).toEqual([]);

    history.execute(contents(["Introduction", "Methods"], doc), doc);
    expect(() =>
      history.execute(contents(["Methods", "Results"], doc), doc),
    ).toThrow();
    expect(doc.cannotGroup(0, runWith(doc, "Methods").snapshot().mcid!)).toBe(
      "grouped",
    );
  });

  test("refuses a table's text", async () => {
    const doc = await open(figureAndTablePdf());
    expect(doc.cannotGroup(0, runWith(doc, "North").snapshot().mcid!)).toBe(
      "in-table",
    );
  });
});
