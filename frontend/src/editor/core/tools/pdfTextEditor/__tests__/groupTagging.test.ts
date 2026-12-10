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
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { SetBlockGroupCommand } from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import { TagTextRangeCommand } from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
import { UntagTableCommand } from "@editor/tools/pdfTextEditor/commands/UntagTableCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { readFileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import { detectContents } from "@editor/tools/pdfTextEditor/util/contentsDetection";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  buildClassicPdf,
  CONTENTS_FIXTURE,
  contentsPdf,
  figureAndTablePdf,
  streamBody,
  taggedPagePdf,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const DOCUMENT = CONTENTS_FIXTURE.document;
const ENTRIES = ["Introduction", "Methods", "Results"];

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

/** Make the texts' blocks contents entries, or with `leave` take them out. */
function contents(
  texts: readonly string[],
  doc: EditorDocument,
  leave = false,
) {
  return new SetBlockGroupCommand({
    type: leave ? null : "TOC",
    runs: texts.map((text) => ({ pageIndex: 0, runId: runWith(doc, text).id })),
  });
}

function groupKey(doc: EditorDocument, text: string): string | null {
  return doc.groupOf(0, runWith(doc, text).snapshot().mcid!)?.key ?? null;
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

  test("adds an entry tagged next to a table of contents to it", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(["Introduction", "Methods"], doc), doc);
    history.execute(contents(["Results"], doc), doc);
    expect(groupKey(doc, "Results")).not.toBeNull();
    expect(groupKey(doc, "Results")).toBe(groupKey(doc, "Introduction"));
  });

  test("joins the tables of contents either side of a new entry", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(["Introduction"], doc), doc);
    history.execute(contents(["Results"], doc), doc);
    expect(groupKey(doc, "Results")).not.toBe(groupKey(doc, "Introduction"));

    history.execute(contents(["Methods"], doc), doc);
    expect(entries(await saved(doc))).toEqual([["1"], ["2"], ["3"]]);
    history.undo(doc);
    expect(groupKey(doc, "Methods")).toBeNull();
    expect(groupKey(doc, "Results")).not.toBe(groupKey(doc, "Introduction"));
  });

  test("splits a table of contents around an entry taken out of it", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(ENTRIES, doc), doc);
    history.execute(contents(["Methods"], doc, true), doc);
    expect(groupKey(doc, "Methods")).toBeNull();

    const pdf = await saved(doc);
    expect(kidsOf(pdf, DOCUMENT)).toEqual(["/H1", "/TOC", "/P", "/TOC", "/P"]);
  });

  test("finds an entry after part of it is tagged inside it", async () => {
    const doc = await open(contentsPdf());
    const history = new HistoryStack();
    history.execute(contents(ENTRIES, doc), doc);
    const run = runWith(doc, "Methods");
    const start = run.text.lastIndexOf("4");
    history.execute(
      new TagTextRangeCommand({
        pageIndex: 0,
        runId: run.id,
        start,
        end: start + 1,
        as: "Reference",
      }),
      doc,
    );
    expect(await saved(doc).then(entries)).toHaveLength(3);
  });

  test("keeps the language each entry was read in when they come from different sections", async () => {
    const line = (mcid: number, y: number, words: string) =>
      `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
    const doc = await open(
      taggedPagePdf(
        line(0, 700, "Intro ........ 1") + line(1, 680, "Schluss ........ 9"),
        [
          {
            num: 9,
            body: "<< /Type /StructElem /S /Sect /P 8 0 R /K [11 0 R] /Lang (en-US) >>",
          },
          {
            num: 10,
            body: "<< /Type /StructElem /S /Sect /P 8 0 R /K [12 0 R] /Lang (de-DE) >>",
          },
          {
            num: 11,
            body: "<< /Type /StructElem /S /P /P 9 0 R /Pg 3 0 R /K 0 >>",
          },
          {
            num: 12,
            body: "<< /Type /StructElem /S /P /P 10 0 R /Pg 3 0 R /K 1 >>",
          },
        ],
        [9, 10],
        [11, 12],
      ),
    );
    new HistoryStack().execute(contents(["Intro", "Schluss"], doc), doc);
    const pdf = await saved(doc);
    expect(pdf.valueSpan(pdf.objectBody(11)!, "Lang")).toBeNull();
    expect(pdf.valueSpan(pdf.objectBody(12)!, "Lang")?.text).toBe("(de-DE)");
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

/** Two untagged pages, each with two paragraphs. */
function untaggedPagesPdf(): Uint8Array {
  const pages = [10, 12];
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      {
        num: 2,
        body: `<< /Type /Pages /Kids [${pages.map((p) => `${p} 0 R`).join(" ")}] /Count 2 >>`,
      },
      {
        num: 3,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      ...pages.flatMap((page, i) => [
        {
          num: page,
          body:
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${page + 1} 0 R ` +
            "/Resources << /Font << /F1 3 0 R >> >> >>",
        },
        {
          num: page + 1,
          body: streamBody(
            "",
            `BT /F1 12 Tf 72 700 Td (First ${i}) Tj ET
` + `BT /F1 12 Tf 72 400 Td (Second ${i}) Tj ET`,
          ),
        },
      ]),
    ],
    1,
  );
}

describe("the tagged sample's contents page", () => {
  const PAGE = 4;

  async function openContentsPage() {
    const sample = path.join(
      import.meta.dirname,
      "../../../tests/test-fixtures/tagged-sample.pdf",
    );
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(sample)),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(PAGE));
    const runWith = (text: string) =>
      doc.page(PAGE).runs.find((r) => r.text.includes(text))!;
    return { doc, runWith };
  }

  test("groups its entries as a table of contents, tagging the untagged ones", async () => {
    const { doc, runWith } = await openContentsPage();
    const entries = [
      "Regional performance",
      "Sign-off",
      "Regional revenue",
      "Headcount",
    ].map(runWith);
    new HistoryStack().execute(
      new CompositeCommand([
        ...entries
          .filter((run) => run.snapshot().mcid === undefined)
          .map(
            (run) =>
              new TagTextCommand({ pageIndex: PAGE, runId: run.id, as: "P" }),
          ),
        new SetBlockGroupCommand({
          type: "TOC",
          runs: entries.map((run) => ({ pageIndex: PAGE, runId: run.id })),
        }),
      ]),
      doc,
    );
    const groups = entries.map((run) =>
      doc.groupOf(PAGE, run.snapshot().mcid!),
    );
    expect(new Set(groups.map((group) => group?.key)).size).toBe(1);
    expect(groups[0]).toMatchObject({ type: "TOC" });

    const blob = await exportToBlob(doc);
    const saved = await readFileStructure(
      new Uint8Array(await blob.arrayBuffer()),
    );
    const contentsEntries = saved!.blocks.filter(
      (block) => block.pageIndex === PAGE && block.parent?.type === "TOCI",
    );
    expect(contentsEntries).toHaveLength(6);
  });

  test("finds both tables of contents laid out on the page", async () => {
    const { doc } = await openContentsPage();
    const page = doc.page(PAGE);
    const laidOut = detectContents({
      pageIndex: PAGE,
      runs: page.runs.map((run) => run.snapshot()),
      display: page.display.toData(),
    } as PageSnapshot);
    expect(
      laidOut.map((entries) => entries.map((run) => run.text.split(" ")[0])),
    ).toEqual([
      ["Regional", "Sign-off", "Regional", "Headcount"],
      ["Figure", "Figure"],
    ]);
  });

  test("refuses the entries of the table of contents it already has", async () => {
    const { doc, runWith } = await openContentsPage();
    const mcid = runWith("Figure 1: Revenue").snapshot().mcid!;
    expect(doc.cannotGroup(PAGE, mcid)).toBe("nested");
    expect(doc.canCaption(PAGE, mcid)).toBe(false);
  });
});

describe("groups across pages", () => {
  test("keeps another page's added blocks out of a group, though they reuse its MCIDs", async () => {
    const doc = await EditorDocument.open(untaggedPagesPdf());
    opened.push(doc);
    const history = new HistoryStack();
    const tagged = (pageIndex: number, text: string) => {
      PdfiumTextReader.populate(doc, doc.page(pageIndex));
      const run = doc.page(pageIndex).runs.find((r) => r.text.includes(text))!;
      history.execute(
        new TagTextCommand({ pageIndex, runId: run.id, as: "P" }),
        doc,
      );
      return { pageIndex, runId: run.id, mcid: run.snapshot().mcid! };
    };
    const first = tagged(0, "First 0");
    const second = tagged(0, "Second 0");
    history.execute(
      new SetBlockGroupCommand({ type: "TOC", runs: [first, second] }),
      doc,
    );
    const other = tagged(1, "First 1");
    expect(other.mcid).toBe(first.mcid);

    expect(doc.groupOf(1, other.mcid)).toBeNull();
    expect(doc.cannotGroup(1, other.mcid)).toBeNull();
    expect(doc.groupOf(0, first.mcid)).not.toBeNull();
  });
});

describe("blocks that can't be grouped", () => {
  test("refuses a heading, changing nothing", async () => {
    const doc = await open(contentsPdf());
    expect(() =>
      new HistoryStack().execute(
        contents(["Introduction", "Contents"], doc),
        doc,
      ),
    ).toThrow();
    expect(doc.structureEdits()).toEqual([]);
  });

  test("refuses paragraphs inside another element, such as a contents entry", async () => {
    const element = (num: number, type: string, parent: number, k: string) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${k} >>`,
    });
    const line = (mcid: number, y: number, words: string) =>
      `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
    const doc = await open(
      taggedPagePdf(
        line(0, 700, "Intro 1") +
          line(1, 680, "Close 9") +
          line(2, 500, "Body one") +
          line(3, 400, "Body two"),
        [
          element(9, "TOC", 8, "[10 0 R 11 0 R]"),
          element(10, "TOCI", 9, "[12 0 R]"),
          element(11, "TOCI", 9, "[13 0 R]"),
          element(12, "P", 10, "0"),
          element(13, "H2", 11, "1"),
          element(14, "P", 8, "2"),
          element(15, "P", 8, "3"),
        ],
        [9, 14, 15],
        [12, 13, 14, 15],
      ),
    );
    expect(doc.cannotGroup(0, 0)).toBe("nested");
    expect(doc.canCaption(0, 0)).toBe(false);
    // A retag to P would not get a heading out of the entry.
    expect(doc.cannotGroup(0, 1)).toBe("nested");
    expect(doc.cannotGroup(0, 2)).toBeNull();
  });

  test("refuses the cells of a table switched to text, which the table may take back", async () => {
    const doc = await open(figureAndTablePdf());
    const north = runWith(doc, "North").snapshot().mcid!;
    new HistoryStack().execute(
      new UntagTableCommand({ pageIndex: 0, mcid: north }),
      doc,
    );
    expect(doc.structure(0).block(north)!.type).toBe("P");
    expect(doc.cannotGroup(0, north)).toBe("nested");
  });

  test("refuses a table's text", async () => {
    const doc = await open(figureAndTablePdf());
    expect(doc.cannotGroup(0, runWith(doc, "North").snapshot().mcid!)).toBe(
      "in-table",
    );
  });
});
