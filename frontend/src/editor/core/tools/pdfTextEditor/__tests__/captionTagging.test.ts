// @vitest-environment node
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
import { InsertImageCommand } from "@editor/tools/pdfTextEditor/commands/InsertImageCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { SetCaptionCommand } from "@editor/tools/pdfTextEditor/commands/SetCaptionCommand";
import { TagImageCommand } from "@editor/tools/pdfTextEditor/commands/TagImageCommand";
import { TagTableCommand } from "@editor/tools/pdfTextEditor/commands/TagTableCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import { UntagTableCommand } from "@editor/tools/pdfTextEditor/commands/UntagTableCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { CaptionHolder } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { detectTables } from "@editor/tools/pdfTextEditor/util/tableDetection";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const FIXTURES = path.resolve(__dirname, "../../../tests/test-fixtures");
const FIGURE = 9;
const TABLE = 12;

/**
 * A Figure (MCID 0) drawn as a box, a P under it, a P over a one-row Table
 * (MCIDs 3 and 4), then two untagged lines: one under the table, one low on
 * the page.
 */
function figureAndTablePdf(): Uint8Array {
  const text = (tag: string, mcid: number, y: number, words: string) =>
    `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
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
          "/Figure <</MCID 0>> BDC 72 600 200 100 re f EMC\n" +
            text("P", 1, 580, "Figure 1. Sales by quarter") +
            text("P", 2, 540, "Table 1. Regions") +
            text("TD", 3, 520, "North") +
            text("TD", 4, 520, "South").replace("72 520", "200 520") +
            "BT /F1 12 Tf 72 490 Td (Source: annual survey) Tj ET\n" +
            "BT /F1 12 Tf 72 100 Td (Our logo) Tj ET\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R 10 0 R 11 0 R 14 0 R 15 0 R]] >> /ParentTreeNextKey 1 >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R 10 0 R 11 0 R 12 0 R] >>",
      },
      {
        num: FIGURE,
        body: "<< /Type /StructElem /S /Figure /P 8 0 R /Pg 3 0 R /K 0 /Alt (Bar chart) >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 1 >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 2 >>",
      },
      {
        num: TABLE,
        body: "<< /Type /StructElem /S /Table /P 8 0 R /K [13 0 R] >>",
      },
      {
        num: 13,
        body: "<< /Type /StructElem /S /TR /P 12 0 R /K [14 0 R 15 0 R] >>",
      },
      {
        num: 14,
        body: "<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 3 >>",
      },
      {
        num: 15,
        body: "<< /Type /StructElem /S /TD /P 13 0 R /Pg 3 0 R /K 4 >>",
      },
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

function mcidOf(doc: EditorDocument, text: string): number {
  const mcid = runWith(doc, text).snapshot().mcid;
  if (mcid === undefined) throw new Error(`"${text}" is untagged`);
  return mcid;
}

function caption(
  doc: EditorDocument,
  history: HistoryStack,
  text: string,
  holder: Omit<CaptionHolder, "pageIndex">,
): void {
  history.execute(
    new SetCaptionCommand({
      pageIndex: 0,
      mcid: mcidOf(doc, text),
      holder: { pageIndex: 0, ...holder },
    }),
    doc,
  );
}

/** Give untagged text a P, then make it a caption. */
function tagAsCaption(
  doc: EditorDocument,
  history: HistoryStack,
  text: string,
  holder: Omit<CaptionHolder, "pageIndex">,
): void {
  const run = runWith(doc, text);
  history.execute(
    new TagTextCommand({ pageIndex: 0, runId: run.id, as: "P" }),
    doc,
  );
  caption(doc, history, text, holder);
}

/** An element's kids: an MCID as its number, a child element as its /S. */
function kidsOf(pdf: RawPdf, num: number): string[] {
  return elementKids(pdf, pdf.objectBody(num)!)!.map((kid) => {
    const ref = referencedObject(kid);
    return ref === null ? kid : `/${pdf.dictName(pdf.objectBody(ref)!, "S")}`;
  });
}

function kidNamed(pdf: RawPdf, num: number, type: string): number {
  const kid = elementKids(pdf, pdf.objectBody(num)!)!
    .map(referencedObject)
    .find(
      (ref) => ref !== null && pdf.dictName(pdf.objectBody(ref)!, "S") === type,
    );
  if (kid == null) throw new Error(`no /${type} under ${num}`);
  return kid;
}

function documentElement(pdf: RawPdf): number {
  const catalog = pdf.objectBody(pdf.rootNum)!;
  const root = pdf.objectBody(pdf.dictRef(catalog, "StructTreeRoot")!)!;
  return pdf.dictRef(root, "K")!;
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

describe("making the file's text a caption", () => {
  test("moves a paragraph under a figure into it, as its last kid", async () => {
    const doc = await open(figureAndTablePdf());
    caption(doc, new HistoryStack(), "Figure 1.", { mcid: 0, first: false });
    const mcid = mcidOf(doc, "Figure 1.");
    expect(doc.structure(0).block(mcid)!.type).toBe("Caption");
    expect(doc.captionOf(0, mcid)).toEqual({
      pageIndex: 0,
      mcid: 0,
      first: false,
    });

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/Figure",
      "/P",
      "/Table",
    ]);
    expect(kidsOf(pdf, FIGURE)).toEqual(["0", "/Caption"]);
    const moved = pdf.objectBody(kidNamed(pdf, FIGURE, "Caption"))!;
    expect(pdf.dictRef(moved, "P")).toBe(FIGURE);
    expect(kidsOf(pdf, kidNamed(pdf, FIGURE, "Caption"))).toEqual(["1"]);
  });

  test("moves a paragraph over a table into it, as its first kid", async () => {
    const doc = await open(figureAndTablePdf());
    caption(doc, new HistoryStack(), "Table 1.", {
      mcid: mcidOf(doc, "South"),
      first: true,
    });

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/Figure",
      "/P",
      "/Table",
    ]);
    expect(kidsOf(pdf, TABLE)).toEqual(["/Caption", "/TR"]);
  });

  test("undo gives the paragraph back its type, and the save leaves it in place", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    caption(doc, history, "Figure 1.", { mcid: 0, first: false });
    history.undo(doc);
    const mcid = mcidOf(doc, "Figure 1.");
    expect(doc.structure(0).block(mcid)!.type).toBe("P");
    expect(doc.captionOf(0, mcid)).toBeNull();
    expect(doc.structureEdits()).toEqual([]);

    history.redo(doc);
    expect(doc.structureEdits()).toMatchObject([
      { type: "Caption" },
      { caption: { of: "Figure", first: false } },
    ]);
  });

  test("a retag of a caption as other text keeps it in place, and undoing that makes it the caption again", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    caption(doc, history, "Figure 1.", { mcid: 0, first: false });
    const mcid = mcidOf(doc, "Figure 1.");
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H2" }),
      doc,
    );
    expect(doc.captionOf(0, mcid)).toBeNull();
    expect(doc.structureEdits()).toEqual([
      expect.objectContaining({ type: "H2" }),
    ]);

    history.undo(doc);
    expect(doc.captionOf(0, mcid)).toMatchObject({ mcid: 0 });
    expect(kidsOf(await saved(doc), FIGURE)).toEqual(["0", "/Caption"]);
  });

  test("saves a caption of a table since untagged where it stands", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    const south = mcidOf(doc, "South");
    caption(doc, history, "Table 1.", { mcid: south, first: true });
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid: south }), doc);
    expect(doc.structureEdits().some((edit) => edit.caption)).toBe(false);

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/Figure",
      "/P",
      "/Caption",
      "/P",
      "/P",
    ]);
  });
});

describe("text that can't be made a caption", () => {
  test("refuses text in a table, and a holder that is neither a figure nor a table", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    expect(() =>
      caption(doc, history, "North", { mcid: 0, first: false }),
    ).toThrow();
    expect(() =>
      caption(doc, history, "Figure 1.", {
        mcid: mcidOf(doc, "Table 1."),
        first: false,
      }),
    ).toThrow();
    expect(() =>
      doc.setRetag(0, mcidOf(doc, "Figure 1."), "Caption"),
    ).toThrow();
    expect(doc.structureEdits()).toEqual([]);
  });

  test("keeps the file's own captions from being retagged", async () => {
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(path.join(FIXTURES, "tagged-sample.pdf"))),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(3));
    const structure = doc.structure(3);
    const own = structure.elements.find((el) => el.block.type === "Caption")!;
    expect(structure.cannotRetag(own.mcids[0])).toBe("not-text");
  });
});

describe("making text the session tags a caption", () => {
  test("moves untagged text under a table into it, as its last kid", async () => {
    const doc = await open(figureAndTablePdf());
    tagAsCaption(doc, new HistoryStack(), "Source:", {
      mcid: mcidOf(doc, "North"),
      first: false,
    });

    const pdf = await saved(doc);
    expect(kidsOf(pdf, TABLE)).toEqual(["/TR", "/Caption"]);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/Figure",
      "/P",
      "/P",
      "/Table",
    ]);
  });

  test("moves untagged text under an image the session tagged into its figure", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    const insert = new InsertImageCommand({
      pageIndex: 0,
      rgba: new Uint8ClampedArray([255, 0, 0, 255]),
      pixelWidth: 1,
      pixelHeight: 1,
      x: 72,
      y: 120,
      width: 40,
      height: 40,
    });
    history.execute(insert, doc);
    const image = doc.page(0).findImage(insert.insertedImageId!)!;
    history.execute(
      new TagImageCommand({
        pageIndex: 0,
        imageId: image.id,
        as: "Figure",
        alt: "Logo",
      }),
      doc,
    );
    tagAsCaption(doc, history, "Our logo", { mcid: image.mcid!, first: false });

    const pdf = await saved(doc);
    const figures = elementKids(pdf, pdf.objectBody(documentElement(pdf))!)!
      .map(referencedObject)
      .filter(
        (ref): ref is number =>
          ref !== null && pdf.dictName(pdf.objectBody(ref)!, "S") === "Figure",
      );
    expect(figures).toHaveLength(2);
    expect(kidsOf(pdf, figures[1])).toEqual([String(image.mcid), "/Caption"]);
  });

  test("moves text into a table the session tagged", async () => {
    const doc = await open(
      new Uint8Array(await readFile(path.join(FIXTURES, "table-sample.pdf"))),
    );
    const runs = doc.page(0).runs.map((run) => run.snapshot());
    const [table] = detectTables(runs, 0);
    const inTable = new Set(table.cells.flatMap((cell) => cell.runIds));
    const outside = doc
      .page(0)
      .runs.find((run) => !inTable.has(run.id) && run.text.trim())!;
    const history = new HistoryStack();
    history.execute(new TagTableCommand({ pageIndex: 0, table }), doc);
    const cell = doc.page(0).findRun(table.cells[0].runIds[0])!;
    tagAsCaption(doc, history, outside.text.trim(), {
      mcid: cell.snapshot().mcid!,
      first: true,
    });

    const pdf = await saved(doc);
    const added = elementKids(pdf, pdf.objectBody(documentElement(pdf))!)!
      .map(referencedObject)
      .find(
        (ref) =>
          ref !== null && pdf.dictName(pdf.objectBody(ref)!, "S") === "Table",
      )!;
    expect(kidsOf(pdf, added)[0]).toBe("/Caption");
  });
});
