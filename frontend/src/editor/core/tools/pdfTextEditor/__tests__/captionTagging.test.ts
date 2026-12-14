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
import { TagTextRangeCommand } from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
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
import { captionHolderFor } from "@editor/tools/pdfTextEditor/util/captionPlacement";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { detectTables } from "@editor/tools/pdfTextEditor/util/tableDetection";
import {
  CAPTION_FIXTURE,
  figureAndTablePdf,
  taggedPagePdf,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const FIXTURES = path.resolve(__dirname, "../../../tests/test-fixtures");
const FIGURE = CAPTION_FIXTURE.figure;
const TABLE = CAPTION_FIXTURE.table;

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
      runId: runWith(doc, text).id,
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

  test("undoing a caption made again gives back the one before, through a later undo of a retag", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    caption(doc, history, "Figure 1.", { mcid: 0, first: false });
    const mcid = mcidOf(doc, "Figure 1.");
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H2" }),
      doc,
    );
    caption(doc, history, "Figure 1.", {
      mcid: mcidOf(doc, "South"),
      first: false,
    });
    history.undo(doc);
    expect(doc.structure(0).block(mcid)!.type).toBe("H2");
    history.undo(doc);
    expect(doc.captionOf(0, mcid)).toEqual({
      pageIndex: 0,
      mcid: 0,
      first: false,
    });
  });

  test("saves a caption of a table since untagged as a paragraph where it stands", async () => {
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
      "/P",
      "/P",
      "/P",
    ]);
  });

  test("saves a caption the session tagged, of a table since untagged, as a paragraph", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    const south = mcidOf(doc, "South");
    tagAsCaption(doc, history, "Source:", { mcid: south, first: false });
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid: south }), doc);

    const pdf = await saved(doc);
    const types = kidsOf(pdf, documentElement(pdf));
    expect(types).not.toContain("/Caption");
    expect(types.filter((type) => type === "/P")).toHaveLength(5);
  });

  test("moves a block cut from a paragraph, not the paragraph it was cut from", async () => {
    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    const run = runWith(doc, "Table 1.");
    const start = run.text.indexOf("Regions");
    history.execute(
      new TagTextRangeCommand({
        pageIndex: 0,
        runId: run.id,
        start,
        end: start + "Regions".length,
        as: "P",
      }),
      doc,
    );
    caption(doc, history, "Regions", {
      mcid: mcidOf(doc, "South"),
      first: true,
    });

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/Figure",
      "/P",
      "/P",
      "/Table",
    ]);
    expect(kidsOf(pdf, TABLE)).toEqual(["/Caption", "/TR"]);
    expect(kidsOf(pdf, kidNamed(pdf, TABLE, "Caption"))).toEqual([
      String(mcidOf(doc, "Regions")),
    ]);
  });

  test("keeps the language a caption was read in when its figure's differs", async () => {
    const doc = await open(
      taggedPagePdf(
        "/Figure <</MCID 0>> BDC 72 600 200 100 re f EMC\n" +
          "/P <</MCID 1>> BDC BT /F1 12 Tf 72 580 Td (Figure 1. Sales) Tj ET EMC\n",
        [
          {
            num: 9,
            body: "<< /Type /StructElem /S /Figure /P 8 0 R /Pg 3 0 R /K 0 /Lang (fr-FR) /Alt (Chart) >>",
          },
          {
            num: 10,
            body: "<< /Type /StructElem /S /Sect /P 8 0 R /K [11 0 R] /Lang (en-US) >>",
          },
          {
            num: 11,
            body: "<< /Type /StructElem /S /P /P 10 0 R /Pg 3 0 R /K 1 >>",
          },
        ],
        [9, 10],
        [9, 11],
      ),
    );
    caption(doc, new HistoryStack(), "Figure 1.", { mcid: 0, first: false });
    const pdf = await saved(doc);
    expect(pdf.dictRef(pdf.objectBody(11)!, "P")).toBe(9);
    expect(pdf.valueSpan(pdf.objectBody(11)!, "Lang")?.text).toBe("(en-US)");
  });
});

describe("text that can't be made a caption", () => {
  test("refuses a second caption, for a table with one of the file's or the session's", async () => {
    const element = (num: number, type: string, parent: number, k: string) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${k} >>`,
    });
    const own = await open(
      taggedPagePdf(
        "/P <</MCID 0>> BDC BT /F1 12 Tf 72 560 Td (Staff list) Tj ET EMC\n" +
          "/TD <</MCID 1>> BDC BT /F1 12 Tf 72 540 Td (Alice) Tj ET EMC\n" +
          "/P <</MCID 2>> BDC BT /F1 12 Tf 72 520 Td (Table 2. Staff) Tj ET EMC\n",
        [
          element(9, "P", 8, "0"),
          element(10, "Table", 8, "[11 0 R 13 0 R]"),
          element(11, "TR", 10, "[12 0 R]"),
          element(12, "TD", 11, "1"),
          element(13, "Caption", 10, "2"),
        ],
        [9, 10],
        [9, 12, 13],
      ),
    );
    expect(
      captionHolderFor(own, [runWith(own, "Staff list").snapshot()]),
    ).toBeNull();
    expect(() =>
      caption(own, new HistoryStack(), "Staff list", { mcid: 1, first: true }),
    ).toThrow();

    const doc = await open(figureAndTablePdf());
    const history = new HistoryStack();
    const south = mcidOf(doc, "South");
    caption(doc, history, "Table 1.", { mcid: south, first: true });
    const holderFor = (text: string) =>
      captionHolderFor(doc, [runWith(doc, text).snapshot()]);
    expect(holderFor("Table 1.")).toMatchObject({ first: true });
    expect(holderFor("Source:")).toBeNull();
    expect(() =>
      tagAsCaption(doc, history, "Source:", { mcid: south, first: false }),
    ).toThrow();
  });

  test("refuses a paragraph inside the figure it would caption", async () => {
    const doc = await open(
      taggedPagePdf(
        "/Figure <</MCID 0>> BDC BT /F1 12 Tf 72 600 Td (Bar chart) Tj ET EMC\n" +
          "/P <</MCID 1>> BDC BT /F1 12 Tf 72 580 Td (Chart notes) Tj ET EMC\n",
        [
          {
            num: 9,
            body: "<< /Type /StructElem /S /Figure /P 8 0 R /Pg 3 0 R /K [0 10 0 R] /Alt (Chart) >>",
          },
          {
            num: 10,
            body: "<< /Type /StructElem /S /Div /P 9 0 R /K [11 0 R] >>",
          },
          {
            num: 11,
            body: "<< /Type /StructElem /S /P /P 10 0 R /Pg 3 0 R /K 1 >>",
          },
        ],
        [9],
        [9, 11],
      ),
    );
    expect(doc.canCaption(0, 1)).toBe(true);
    expect(
      captionHolderFor(doc, [runWith(doc, "Chart notes").snapshot()]),
    ).toBeNull();
    expect(() =>
      caption(doc, new HistoryStack(), "Chart notes", {
        mcid: 0,
        first: false,
      }),
    ).toThrow();
  });

  test("refuses a paragraph already inside a table's caption", async () => {
    const element = (num: number, type: string, parent: number, k: string) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${k} >>`,
    });
    const doc = await open(
      taggedPagePdf(
        "/P <</MCID 0>> BDC BT /F1 12 Tf 72 540 Td (Table 2. Staff) Tj ET EMC\n" +
          "/TD <</MCID 1>> BDC BT /F1 12 Tf 72 520 Td (Alice) Tj ET EMC\n",
        [
          element(9, "Table", 8, "[10 0 R 12 0 R]"),
          element(10, "Caption", 9, "[11 0 R]"),
          element(11, "P", 10, "0"),
          element(12, "TR", 9, "[13 0 R]"),
          element(13, "TD", 12, "1"),
        ],
        [9],
        [11, 13],
      ),
    );
    expect(doc.canCaption(0, 0)).toBe(false);
    expect(
      captionHolderFor(doc, [runWith(doc, "Table 2.").snapshot()]),
    ).toBeNull();
    expect(() =>
      caption(doc, new HistoryStack(), "Table 2.", { mcid: 1, first: true }),
    ).toThrow();
    expect(doc.structureEdits()).toEqual([]);
  });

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

/** Insert a 40pt square image at (72, 120) and tag it as a Figure. */
function insertFigure(doc: EditorDocument, history: HistoryStack) {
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
  return image;
}

describe("going between a caption and what it captions", () => {
  test("finds the file's own table from its caption, and back", async () => {
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(path.join(FIXTURES, "tagged-sample.pdf"))),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(3));
    const mcidOn = (text: string) =>
      doc
        .page(3)
        .runs.find((r) => r.text.includes(text))!
        .snapshot().mcid!;
    const caption = mcidOn("Table 1: Revenue by region");
    const holder = doc.holderOfCaption(3, caption)!;
    expect(doc.table(holder.pageIndex, holder.mcid)).not.toBeNull();
    expect(doc.captionOfHolder(3, mcidOn("$4.2M"))).toEqual({
      pageIndex: 3,
      mcid: caption,
    });
    expect(doc.captionOfHolder(3, mcidOn("Headcount"))).toBeNull();
  });

  test("finds a table from the caption the session made, and back", async () => {
    const doc = await open(figureAndTablePdf());
    const south = mcidOf(doc, "South");
    caption(doc, new HistoryStack(), "Table 1.", { mcid: south, first: true });
    expect(doc.holderOfCaption(0, mcidOf(doc, "Table 1."))).toEqual({
      pageIndex: 0,
      mcid: south,
    });
    expect(doc.captionOfHolder(0, mcidOf(doc, "North"))).toEqual({
      pageIndex: 0,
      mcid: mcidOf(doc, "Table 1."),
    });
    expect(doc.holderOfCaption(0, mcidOf(doc, "Figure 1."))).toBeNull();
  });
});

describe("the tagged sample's figure caption", () => {
  test("offers the figure above the untagged caption line under it", async () => {
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(path.join(FIXTURES, "tagged-sample.pdf"))),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(4));
    const run = doc
      .page(4)
      .runs.find((r) =>
        r.text.includes("Figure 2: Revenue by region, Q3 2026"),
      )!;
    const holder = captionHolderFor(doc, [run.snapshot()]);
    expect(holder).toMatchObject({ pageIndex: 4, first: false });
    expect(doc.structure(4).block(holder!.mcid)!.type).toBe("Figure");
  });
});

describe("which Figure or Table text can caption", () => {
  const holderFor = (doc: EditorDocument, text: string) =>
    captionHolderFor(doc, [runWith(doc, text).snapshot()]);

  test("finds the table under a title, and over untagged text", async () => {
    const doc = await open(figureAndTablePdf());
    const over = holderFor(doc, "Table 1.");
    expect(over).toMatchObject({ pageIndex: 0, first: true });
    expect(doc.table(0, over!.mcid)?.key).toBe(
      doc.table(0, mcidOf(doc, "North"))!.key,
    );
    expect(holderFor(doc, "Source:")).toMatchObject({ first: false });
  });

  test("finds an image the session tagged as a figure", async () => {
    const doc = await open(figureAndTablePdf());
    const image = insertFigure(doc, new HistoryStack());
    expect(holderFor(doc, "Our logo")).toEqual({
      pageIndex: 0,
      mcid: image.mcid,
      first: false,
    });
  });

  test("finds the nearest table past other text", async () => {
    const doc = await open(figureAndTablePdf());
    expect(holderFor(doc, "Figure 1.")).toMatchObject({ first: true });
  });

  test("finds nothing for a table's own text, or far from any figure or table", async () => {
    const doc = await open(figureAndTablePdf());
    expect(holderFor(doc, "North")).toBeNull();
    expect(holderFor(doc, "Our logo")).toBeNull();
  });
});

describe("text under a table whose cells hold paragraphs", () => {
  const element = (num: number, type: string, parent: number, k: string) => ({
    num,
    body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${k} >>`,
  });
  const cellsOfParagraphs = (note: string) =>
    taggedPagePdf(
      "/P <</MCID 0>> BDC BT /F1 12 Tf 72 520 Td (North) Tj ET EMC\n" +
        "/P <</MCID 1>> BDC BT /F1 12 Tf 200 520 Td (South) Tj ET EMC\n" +
        note,
      [
        element(9, "Table", 8, "[10 0 R]"),
        element(10, "TR", 9, "[11 0 R 12 0 R]"),
        element(11, "TD", 10, "[13 0 R]"),
        element(12, "TD", 10, "[14 0 R]"),
        element(13, "P", 11, "0"),
        element(14, "P", 12, "1"),
      ],
      [9],
      [13, 14],
    );

  test("tags it as a paragraph after the table, not in its last cell", async () => {
    const doc = await open(
      cellsOfParagraphs("BT /F1 12 Tf 72 490 Td (Source: survey) Tj ET\n"),
    );
    const run = runWith(doc, "Source:");
    new HistoryStack().execute(
      new TagTextCommand({ pageIndex: 0, runId: run.id, as: "P" }),
      doc,
    );
    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual(["/Table", "/P"]);
  });

  test("makes it the table's caption, and saves", async () => {
    const doc = await open(
      cellsOfParagraphs("BT /F1 12 Tf 72 490 Td (Source: survey) Tj ET\n"),
    );
    tagAsCaption(doc, new HistoryStack(), "Source:", {
      mcid: mcidOf(doc, "South"),
      first: false,
    });
    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual(["/Table"]);
    expect(kidsOf(pdf, 9)).toEqual(["/TR", "/Caption"]);
  });

  test("offers no caption for a line that would be tagged along with other text", async () => {
    const doc = await open(
      cellsOfParagraphs(
        "/P <</MCID 7>> BDC BT /F1 12 Tf 72 490 Td (Source: survey) Tj ET\n" +
          "BT /F1 12 Tf 72 300 Td (Body text about the year.) Tj ET EMC\n",
      ),
    );
    const run = runWith(doc, "Source:");
    expect(captionHolderFor(doc, [run.snapshot()])).toBeNull();
  });
});

describe("text tagged between two list items", () => {
  test("is placed in the first item's body", async () => {
    const element = (num: number, type: string, parent: number, k: string) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${k} >>`,
    });
    const doc = await open(
      taggedPagePdf(
        "/P <</MCID 0>> BDC BT /F1 12 Tf 84 700 Td (First item) Tj ET EMC\n" +
          "BT /F1 12 Tf 84 660 Td (More about the first) Tj ET\n" +
          "/P <</MCID 1>> BDC BT /F1 12 Tf 84 620 Td (Second item) Tj ET EMC\n",
        [
          element(9, "L", 8, "[10 0 R 11 0 R]"),
          element(10, "LI", 9, "[12 0 R]"),
          element(11, "LI", 9, "[13 0 R]"),
          element(12, "LBody", 10, "[14 0 R]"),
          element(13, "LBody", 11, "[15 0 R]"),
          element(14, "P", 12, "0"),
          element(15, "P", 13, "1"),
        ],
        [9],
        [14, 15],
      ),
    );
    const run = runWith(doc, "More about");
    new HistoryStack().execute(
      new TagTextCommand({ pageIndex: 0, runId: run.id, as: "P" }),
      doc,
    );
    const pdf = await saved(doc);
    expect(kidsOf(pdf, 12)).toEqual(["/P", "/P"]);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual(["/L"]);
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
    const image = insertFigure(doc, history);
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
