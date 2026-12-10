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
import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { CompositeCommand } from "@editor/tools/pdfTextEditor/commands/CompositeCommand";
import { SetBlockGroupCommand } from "@editor/tools/pdfTextEditor/commands/SetBlockGroupCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { SetFileListUntaggedCommand } from "@editor/tools/pdfTextEditor/commands/SetFileListUntaggedCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import {
  rangeTagTypes,
  TagTextRangeCommand,
} from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
import { leaves } from "@editor/tools/pdfTextEditor/commands/runLeaves";
import { listCommand } from "@editor/tools/pdfTextEditor/hooks/useListAccessibility";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { ListNumbering } from "@editor/tools/pdfTextEditor/model/PageStructure";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import { fileStructureOf } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import { readTagMarks } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  detectLists,
  type LaidOutItem,
} from "@editor/tools/pdfTextEditor/util/listDetection";
import { innerTags } from "@editor/tools/pdfTextEditor/util/textAccessibility";
import {
  FILE_LIST_FIXTURE,
  fileListPdf,
  LIST_FIXTURE,
  listPdf,
  singleContentPdf,
  taggedPagePdf,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const DOCUMENT = LIST_FIXTURE.document;

const opened: EditorDocument[] = [];

async function open(bytes: Uint8Array): Promise<EditorDocument> {
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  return doc;
}

async function savedBytes(doc: EditorDocument): Promise<Uint8Array> {
  const blob = await exportToBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

async function saved(doc: EditorDocument): Promise<RawPdf> {
  return (await RawPdf.parse(await savedBytes(doc)))!;
}

function runWith(doc: EditorDocument, text: string) {
  const run = doc.page(0).runs.find((r) => r.text.includes(text));
  if (!run) throw new Error(`no run with "${text}"`);
  return run;
}

function mcidOf(doc: EditorDocument, text: string): number {
  return runWith(doc, text).snapshot().mcid!;
}

/** Tag the label leading the text's run, up to its first space, as an Lbl. */
function label(doc: EditorDocument, text: string): TagTextRangeCommand {
  const run = runWith(doc, text);
  return new TagTextRangeCommand({
    pageIndex: 0,
    runId: run.id,
    start: 0,
    end: run.text.search(/\s/),
    as: "Lbl",
  });
}

type Item = [text: string, level: number, numbering?: ListNumbering];

/** Make the texts' blocks items of a list, each at its level, or with `leave` take them out. */
function list(doc: EditorDocument, items: readonly Item[], leave = false) {
  return new SetBlockGroupCommand({
    type: leave ? null : "L",
    runs: items.map(([text, level, numbering]) => ({
      pageIndex: 0,
      runId: runWith(doc, text).id,
      place: { level, numbering: numbering ?? null },
    })),
  });
}

/** Label every item, then list them, in one step; returns each label's MCID once applied. */
function labelledList(
  doc: EditorDocument,
  items: readonly Item[],
): { command: Command; labels: () => number[] } {
  const labels = items.map(([text]) => label(doc, text));
  return {
    command: new CompositeCommand([...labels, list(doc, items)]),
    labels: () => labels.map((cut) => cut.cutMcid!),
  };
}

/**
 * Element `num` as its /S and kids, an MCID as its number and a child
 * element in turn, checking each child's /P names its parent.
 */
function shape(pdf: RawPdf, num: number): string {
  const body = pdf.objectBody(num)!;
  const kids = elementKids(pdf, body)!.map((kid) => {
    const child = referencedObject(kid);
    if (child === null) return kid;
    expect(pdf.dictRef(pdf.objectBody(child)!, "P")).toBe(num);
    return shape(pdf, child);
  });
  return `${pdf.dictName(body, "S")}[${kids.join(" ")}]`;
}

/** The saved lists in the Document, each as its shape. */
function lists(pdf: RawPdf): string[] {
  return elementKids(pdf, pdf.objectBody(DOCUMENT)!)!.flatMap((kid) => {
    const num = referencedObject(kid)!;
    return pdf.dictName(pdf.objectBody(num)!, "S") === "L"
      ? [shape(pdf, num)]
      : [];
  });
}

function documentKids(pdf: RawPdf): string[] {
  return elementKids(pdf, pdf.objectBody(DOCUMENT)!)!.map((kid) => {
    const num = referencedObject(kid)!;
    return `/${pdf.dictName(pdf.objectBody(num)!, "S")}`;
  });
}

/** The object numbers of the elements of type `type` anywhere under element `num`, in order. */
function elementsOf(pdf: RawPdf, num: number, type: string): number[] {
  return elementKids(pdf, pdf.objectBody(num)!)!.flatMap((kid) => {
    const child = referencedObject(kid);
    if (child === null) return [];
    const own = pdf.dictName(pdf.objectBody(child)!, "S") === type;
    return [...(own ? [child] : []), ...elementsOf(pdf, child, type)];
  });
}

function listNumbering(pdf: RawPdf, num: number): string | null {
  const attributes = pdf.resolve(pdf.objectBody(num)!, "A");
  return attributes ? pdf.dictName(attributes, "ListNumbering") : null;
}

/** The tags on the object drawing the first character of the text's run. */
function leadingMarks(doc: EditorDocument, text: string) {
  return readTagMarks(doc.module, leaves(runWith(doc, text))![0].ptr);
}

/**
 * Items "Milk" and "Eggs", Ps of MCIDs 0 and 1 in the Document, each after a
 * bullet drawn apart from it by `bullets`.
 */
function bulletsPdf(bullets: string): Uint8Array {
  const text = (mcid: number, y: number, words: string) =>
    `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf 84 ${y} Td (${words}) Tj ET EMC\n`;
  const paragraph = (num: number, mcid: number) => ({
    num,
    body: `<< /Type /StructElem /S /P /P ${DOCUMENT} 0 R /Pg 3 0 R /K ${mcid} >>`,
  });
  return taggedPagePdf(
    bullets + text(0, 700, "Milk") + text(1, 680, "Eggs"),
    [paragraph(9, 0), paragraph(10, 1)],
    [9, 10],
    [9, 10],
  );
}

// \267 is the bullet in Helvetica's StandardEncoding.
const bullet = (y: number) => `BT /F1 12 Tf 72 ${y} Td (\\267) Tj ET`;

const item = (labelMcid: number, content: string) =>
  `LI[Lbl[${labelMcid}] LBody[${content}]]`;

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

describe("tagging paragraphs as a list", () => {
  test("wraps the items in an L where the first stood, each an LI holding its Lbl and LBody", async () => {
    const doc = await open(listPdf());
    const { command, labels } = labelledList(doc, [
      ["Apples", 0, "Decimal"],
      ["Pears", 0, "Decimal"],
    ]);
    new HistoryStack().execute(command, doc);
    expect(doc.groupOf(0, mcidOf(doc, "Pears"))).toMatchObject({
      type: "L",
      size: 2,
    });

    const pdf = await saved(doc);
    const [apples, pears] = labels();
    expect(documentKids(pdf)).toEqual(["/H1", "/L", "/P", "/P", "/P", "/P"]);
    expect(lists(pdf)).toEqual([`L[${item(apples, "1")} ${item(pears, "2")}]`]);
    const [list] = elementsOf(pdf, DOCUMENT, "L");
    expect(listNumbering(pdf, list)).toBe("Decimal");
  });

  test("a bullet drawn as its own object in the item's tag becomes its Lbl", async () => {
    // \267 is the bullet in Helvetica's StandardEncoding.
    const line = (mcid: number, y: number, words: string) =>
      `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (\\267) Tj ET ` +
      `BT /F1 12 Tf 84 ${y} Td (${words}) Tj ET EMC\n`;
    const paragraph = (num: number, mcid: number) => ({
      num,
      body: `<< /Type /StructElem /S /P /P ${DOCUMENT} 0 R /Pg 3 0 R /K ${mcid} >>`,
    });
    const doc = await open(
      taggedPagePdf(
        line(0, 700, "Milk") + line(1, 680, "Eggs"),
        [paragraph(9, 0), paragraph(10, 1)],
        [9, 10],
        [9, 10],
      ),
    );
    const { command, labels } = labelledList(doc, [
      ["Milk", 0, "Disc"],
      ["Eggs", 0, "Disc"],
    ]);
    new HistoryStack().execute(command, doc);

    const pdf = await saved(doc);
    const [milk, eggs] = labels();
    expect(lists(pdf)).toEqual([`L[${item(milk, "0")} ${item(eggs, "1")}]`]);
    expect(listNumbering(pdf, elementsOf(pdf, DOCUMENT, "L")[0])).toBe("Disc");
  });

  test("an item with no label is an LI holding only its LBody, and an unnumbered list has no ListNumbering", async () => {
    const doc = await open(listPdf());
    new HistoryStack().execute(
      list(doc, [
        ["Apples", 0],
        ["Pears", 0],
      ]),
      doc,
    );
    const pdf = await saved(doc);
    expect(lists(pdf)).toEqual(["L[LI[LBody[1]] LI[LBody[2]]]"]);
    expect(listNumbering(pdf, elementsOf(pdf, DOCUMENT, "L")[0])).toBeNull();
  });

  test("nests deeper items in a list inside the LBody of the item before them", async () => {
    const doc = await open(listPdf());
    const { command, labels } = labelledList(doc, [
      ["Apples", 0, "Decimal"],
      ["Pears", 0, "Decimal"],
      ["Green", 1, "LowerAlpha"],
      ["Red", 1, "LowerAlpha"],
      ["Plums", 0, "Decimal"],
    ]);
    new HistoryStack().execute(command, doc);

    const pdf = await saved(doc);
    const [apples, pears, green, red, plums] = labels();
    const sublist = `L[${item(green, "3")} ${item(red, "4")}]`;
    expect(lists(pdf)).toEqual([
      `L[${item(apples, "1")} LI[Lbl[${pears}] LBody[2 ${sublist}]] ${item(plums, "5")}]`,
    ]);
    const [outer, inner] = elementsOf(pdf, DOCUMENT, "L");
    expect(listNumbering(pdf, outer)).toBe("Decimal");
    expect(listNumbering(pdf, inner)).toBe("LowerAlpha");
  });

  test("reads the items in the order the page shows them, keeping their levels, whatever order they were picked in", async () => {
    const doc = await open(listPdf());
    const items: Item[] = [
      ["Apples", 0],
      ["Pears", 0],
      ["Green", 1],
      ["Red", 1],
      ["Plums", 0],
    ];
    new HistoryStack().execute(list(doc, [...items].reverse()), doc);
    expect(lists(await saved(doc))).toEqual([
      "L[LI[LBody[1]] LI[LBody[2 L[LI[LBody[3]] LI[LBody[4]]]]] LI[LBody[5]]]",
    ]);
  });

  test("tags an untagged item, labels and lists it in one step, and undo leaves nothing", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    const figs = runWith(doc, "Figs");
    const items: Item[] = [
      ["Plums", 0],
      ["Figs", 0],
    ];
    const labels = items.map(([text]) => label(doc, text));
    history.execute(
      new CompositeCommand([
        new TagTextCommand({ pageIndex: 0, runId: figs.id, as: "P" }),
        ...labels,
        list(doc, items),
      ]),
      doc,
    );
    const added = mcidOf(doc, "Figs");
    const [plums, figsLabel] = labels.map((cut) => cut.cutMcid!);

    const pdf = await saved(doc);
    expect(lists(pdf)).toEqual([
      `L[${item(plums, "5")} ${item(figsLabel, String(added))}]`,
    ]);

    history.undo(doc);
    expect(doc.page(0).findRun(figs.id)!.snapshot().mcid).toBeUndefined();
    expect(doc.structureEdits()).toEqual([]);
  });

  test("undo leaves the paragraphs where they stand, and redo lists them again", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    history.execute(
      list(doc, [
        ["Apples", 0],
        ["Pears", 0],
      ]),
      doc,
    );
    history.undo(doc);
    expect(doc.groupOf(0, mcidOf(doc, "Apples"))).toBeNull();
    expect(doc.structureEdits()).toEqual([]);

    history.redo(doc);
    expect(lists(await saved(doc))).toEqual(["L[LI[LBody[1]] LI[LBody[2]]]"]);
  });

  test("an item leaving the middle splits the list in two around it, its sub-list moving up", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    history.execute(
      list(doc, [
        ["Apples", 0],
        ["Pears", 0],
        ["Green", 1],
        ["Red", 1],
        ["Plums", 0],
      ]),
      doc,
    );
    history.execute(list(doc, [["Pears", 0]], true), doc);

    const pdf = await saved(doc);
    expect(documentKids(pdf)).toEqual(["/H1", "/L", "/P", "/L", "/P"]);
    expect(lists(pdf)).toEqual([
      "L[LI[LBody[1]]]",
      "L[LI[LBody[3]] LI[LBody[4]] LI[LBody[5]]]",
    ]);
  });

  test("leaves out an item made decorative, its sub-list taking its place", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    history.execute(
      list(doc, [
        ["Pears", 0],
        ["Green", 1],
        ["Red", 1],
        ["Plums", 0],
      ]),
      doc,
    );
    history.execute(
      new SetDecorativeCommand({
        pageIndex: 0,
        mcid: mcidOf(doc, "Pears"),
        decorative: true,
      }),
      doc,
    );
    expect(lists(await saved(doc))).toEqual([
      "L[LI[LBody[3]] LI[LBody[4]] LI[LBody[5]]]",
    ]);
  });

  test("an item made decorative moves every item nested in it up a level, siblings staying siblings", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    history.execute(
      list(doc, [
        ["Apples", 0],
        ["Pears", 1],
        ["Green", 2],
        ["Red", 2],
        ["Plums", 1],
      ]),
      doc,
    );
    history.execute(
      new SetDecorativeCommand({
        pageIndex: 0,
        mcid: mcidOf(doc, "Pears"),
        decorative: true,
      }),
      doc,
    );
    expect(lists(await saved(doc))).toEqual([
      "L[LI[LBody[1 L[LI[LBody[3]] LI[LBody[4]] LI[LBody[5]]]]]]",
    ]);
  });

  test("joins a list read beside it of its kind, and not one numbered when it is not", async () => {
    const doc = await open(listPdf());
    const history = new HistoryStack();
    history.execute(list(doc, [["Apples", 0, "Decimal"]]), doc);
    history.execute(list(doc, [["Pears", 0, "Decimal"]]), doc);
    history.execute(
      list(doc, [
        ["Green", 0, "Disc"],
        ["Red", 0, "Disc"],
      ]),
      doc,
    );
    history.execute(list(doc, [["Plums", 0, "Decimal"]]), doc);
    expect(lists(await saved(doc))).toEqual([
      "L[LI[LBody[1]] LI[LBody[2]]]",
      "L[LI[LBody[3]] LI[LBody[4]]]",
      "L[LI[LBody[5]]]",
    ]);
  });

  test("an item nested in one read in another language keeps the document's", async () => {
    const doc = await open(listPdf("en-US"));
    new HistoryStack().execute(
      list(doc, [
        ["Apples", 0],
        ["Pears", 0],
        ["Green", 1],
      ]),
      doc,
    );
    const pdf = await saved(doc);
    const lang = (num: number) => {
      const value = pdf.resolve(pdf.objectBody(num)!, "Lang");
      return value && decodeTextString(value.trim());
    };
    expect(lang(12)).toBe("en-US");
    expect(lang(10)).toBeNull();
  });

  test("a label moved out of an item keeps the item's language", async () => {
    const doc = await open(listPdf());
    const { command, labels } = labelledList(doc, [
      ["Apples", 0],
      ["Pears", 0],
    ]);
    new HistoryStack().execute(command, doc);

    const pdf = await saved(doc);
    const [, pears] = labels();
    const lbl = elementsOf(pdf, DOCUMENT, "Lbl").find((num) =>
      elementKids(pdf, pdf.objectBody(num)!)!.includes(String(pears)),
    )!;
    const lang = pdf.resolve(pdf.objectBody(lbl)!, "Lang");
    expect(lang && decodeTextString(lang.trim())).toBe("fr-FR");
    expect(
      pdf.resolve(pdf.objectBody(LIST_FIXTURE.pears)!, "Lang"),
    ).not.toBeNull();
  });

  test("reopened, an item's label and body read as one list item", async () => {
    const doc = await open(listPdf());
    const { command, labels } = labelledList(doc, [
      ["Apples", 0],
      ["Pears", 0],
    ]);
    new HistoryStack().execute(command, doc);
    const [apples] = labels();
    const structure = (await open(await savedBytes(doc))).structure(0);
    expect(structure.element(apples)?.type).toBe("Lbl");
    expect(structure.element(1)?.type).toBe("LBody");
    expect(structure.block(1)).toMatchObject({ type: "LI" });
    expect(structure.block(apples)?.key).toBe(structure.block(1)?.key);
  });
});

describe("labels drawn apart from their item's tag", () => {
  const apart = () =>
    bulletsPdf(`${bullet(700)}\n/Artifact BMC ${bullet(680)} EMC\n`);

  test("takes a bullet drawn untagged or as an artifact into its item as the Lbl", async () => {
    const doc = await open(apart());
    const { command, labels } = labelledList(doc, [
      ["Milk", 0, "Disc"],
      ["Eggs", 0, "Disc"],
    ]);
    new HistoryStack().execute(command, doc);
    const [milk, eggs] = labels();
    expect(leadingMarks(doc, "Milk")).toEqual([{ name: "Lbl", mcid: milk }]);
    expect(leadingMarks(doc, "Eggs")).toEqual([{ name: "Lbl", mcid: eggs }]);

    const bytes = await savedBytes(doc);
    const pdf = (await RawPdf.parse(bytes))!;
    expect(lists(pdf)).toEqual([`L[${item(milk, "0")} ${item(eggs, "1")}]`]);
    expect(listNumbering(pdf, elementsOf(pdf, DOCUMENT, "L")[0])).toBe("Disc");
    const reopened = await open(bytes);
    expect(reopened.structure(0).element(milk)?.type).toBe("Lbl");
    expect(reopened.structure(0).element(eggs)?.type).toBe("Lbl");
  });

  test("undo puts the bullets back as they were drawn, and redo takes them in again", async () => {
    const doc = await open(apart());
    const history = new HistoryStack();
    history.execute(
      labelledList(doc, [
        ["Milk", 0],
        ["Eggs", 0],
      ]).command,
      doc,
    );
    history.undo(doc);
    expect(leadingMarks(doc, "Milk")).toEqual([]);
    expect(leadingMarks(doc, "Eggs")).toEqual([
      { name: "Artifact", mcid: null },
    ]);
    expect(doc.structureEdits()).toEqual([]);

    history.redo(doc);
    expect(lists(await saved(doc))).toHaveLength(1);
  });

  test("a bullet drawn in one artifact with another leaves the other an artifact", async () => {
    const doc = await open(
      bulletsPdf(`/Artifact BMC ${bullet(700)} ${bullet(680)} EMC\n`),
    );
    const cut = label(doc, "Milk");
    new HistoryStack().execute(cut, doc);
    expect(leadingMarks(doc, "Milk")).toEqual([
      { name: "Lbl", mcid: cut.cutMcid },
    ]);
    expect(leadingMarks(doc, "Eggs")).toEqual([
      { name: "Artifact", mcid: null },
    ]);
  });

  test("offers a label for a bullet beside its item's text", async () => {
    const doc = await open(apart());
    const run = runWith(doc, "Milk");
    expect(rangeTagTypes(doc, 0, run.id, 0, 1)).toContain("Lbl");
  });

  test("refuses part of an untagged object, and changes nothing", async () => {
    const doc = await open(
      bulletsPdf("BT /F1 12 Tf 72 700 Td (\\267\\267) Tj ET\n"),
    );
    const run = runWith(doc, "Milk");
    expect(run.text).toMatch(/^•• Milk/);
    expect(rangeTagTypes(doc, 0, run.id, 0, 1)).toEqual([]);
    const cut = new TagTextRangeCommand({
      pageIndex: 0,
      runId: run.id,
      start: 0,
      end: 1,
      as: "Lbl",
    });
    expect(() => new HistoryStack().execute(cut, doc)).toThrow();
    expect(leadingMarks(doc, "Milk")).toEqual([]);
    expect(doc.structureEdits()).toEqual([]);
  });
});

/** The lists laid out on the document's first page. */
function laidOut(doc: EditorDocument): LaidOutItem[][] {
  const page = doc.page(0);
  return detectLists({
    pageIndex: 0,
    runs: page.runs.map((run) => run.snapshot()),
    display: page.display.toData(),
  } as PageSnapshot);
}

/** Every saved list not nested in another, as its shape, each Lbl's MCID dropped. */
function allLists(pdf: RawPdf): string[] {
  return pdf
    .objectNumbers()
    .filter((num) => {
      const body = pdf.objectBody(num)!;
      if (pdf.dictName(body, "S") !== "L") return false;
      const parent = pdf.dictRef(body, "P");
      return pdf.dictName(pdf.objectBody(parent!)!, "S") !== "LBody";
    })
    .map((num) => shape(pdf, num).replace(/Lbl\[\d+\]/g, "Lbl"));
}

describe("lists laid out on the page", () => {
  test("tags them as a list in one step, nesting the indented items and tagging the untagged one", async () => {
    const doc = await open(listPdf());
    const [items] = laidOut(doc);
    expect(items.map(({ run, level }) => `${run.text}:${level}`)).toEqual([
      "1. Apples:0",
      "2. Pears:0",
      "a. Green:1",
      "b. Red:1",
      "3. Plums:0",
      "4. Figs:0",
    ]);
    const history = new HistoryStack();
    history.execute(listCommand(doc, items)!, doc);
    expect(doc.groupOf(0, mcidOf(doc, "Figs"))).toMatchObject({
      type: "L",
      size: 6,
    });

    const pdf = await saved(doc);
    const figs = mcidOf(doc, "Figs");
    const body = (content: string) => `LI[Lbl LBody[${content}]]`;
    const sublist = `L[${body("3")} ${body("4")}]`;
    expect(allLists(pdf)).toEqual([
      `L[${body("1")} ${body(`2 ${sublist}`)} ${body("5")} ${body(`${figs}`)}]`,
    ]);
    const [outer, inner] = elementsOf(pdf, DOCUMENT, "L");
    expect(listNumbering(pdf, outer)).toBe("Decimal");
    expect(listNumbering(pdf, inner)).toBe("LowerAlpha");

    history.undo(doc);
    expect(doc.structureEdits()).toEqual([]);
  });

  test("tags an untagged page's bullets as a list, each bullet its Lbl", async () => {
    const line = (y: number, words: string) =>
      `BT /F1 12 Tf 72 ${y} Td (\\267) Tj ET BT /F1 12 Tf 84 ${y} Td (${words}) Tj ET\n`;
    const doc = await open(
      singleContentPdf(
        "BT /F1 12 Tf 72 720 Td (Shopping list for the week ahead) Tj ET\n" +
          line(700, "Milk") +
          line(686, "Eggs"),
      ),
    );
    const [items] = laidOut(doc);
    expect(items.map(({ label }) => label.numbering)).toEqual(["Disc", "Disc"]);
    new HistoryStack().execute(listCommand(doc, items)!, doc);

    const pdf = await saved(doc);
    expect(allLists(pdf)).toEqual([
      `L[LI[Lbl LBody[${mcidOf(doc, "Milk")}]] LI[Lbl LBody[${mcidOf(doc, "Eggs")}]]]`,
    ]);
    const [list] = pdf
      .objectNumbers()
      .filter((num) => pdf.dictName(pdf.objectBody(num)!, "S") === "L");
    expect(listNumbering(pdf, list)).toBe("Disc");
  });

  test("refuses items sharing a block, changing nothing", async () => {
    const doc = await open(
      taggedPagePdf(
        "/P <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (1. One) Tj ET " +
          "BT /F1 12 Tf 72 680 Td (2. Two) Tj ET EMC\n",
        [
          {
            num: 9,
            body: `<< /Type /StructElem /S /P /P ${DOCUMENT} 0 R /Pg 3 0 R /K 0 >>`,
          },
        ],
        [9],
        [9],
      ),
    );
    const [items] = laidOut(doc);
    expect(items).toHaveLength(2);
    expect(listCommand(doc, items)).toBeNull();
  });
});

describe("untagging the file's lists", () => {
  const key = String(FILE_LIST_FIXTURE.list);
  const untag = (untagged = true) =>
    new SetFileListUntaggedCommand({ key, untagged });

  /** The element owning each MCID on the page, by the saved ParentTree. */
  function owners(pdf: RawPdf): Record<number, string> {
    const out: Record<number, string> = {};
    for (const el of fileStructureOf(pdf)!.pages.get(0)!.elements) {
      for (const mcid of el.mcids) out[mcid] = el.key;
    }
    return out;
  }

  test("reads the list and every item in it, its nested list's included", async () => {
    const doc = await open(fileListPdf());
    expect(doc.fileList(0, mcidOf(doc, "Green"))).toEqual({
      key,
      items: 4,
      cannotEdit: null,
    });
    expect(doc.fileList(0, mcidOf(doc, "That is all"))).toBeNull();
  });

  test("makes each item a paragraph where it stood, the items nested in it after it", async () => {
    const doc = await open(fileListPdf());
    new HistoryStack().execute(untag(), doc);
    const pears = runWith(doc, "Pears").snapshot();
    expect(doc.structure(0).block(pears.mcid!)!.type).toBe("P");
    expect(innerTags(doc, pears)).toEqual([]);
    expect(doc.fileList(0, pears.mcid!)).toBeNull();
    expect(doc.untaggedFileList(0, pears.mcid!)).toEqual({ key, items: 4 });

    const pdf = await saved(doc);
    expect(shape(pdf, DOCUMENT)).toBe(
      "Document[H1[0] P[1 2] P[3 4] P[5 6] P[7] P[8] P[9]]",
    );
    const {
      apples,
      pears: pearsItem,
      green,
      plums,
      plumsBody,
    } = FILE_LIST_FIXTURE;
    expect(owners(pdf)).toMatchObject({
      1: String(apples),
      2: String(apples),
      4: String(pearsItem),
      6: String(green),
      7: String(plums),
      8: String(plumsBody),
    });
  });

  test("puts the list back, dropping its items' retags until that is undone", async () => {
    const doc = await open(fileListPdf());
    const history = new HistoryStack();
    history.execute(untag(), doc);
    const mcid = mcidOf(doc, "Pears");
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H2" }),
      doc,
    );
    expect(shape(await saved(doc), DOCUMENT)).toBe(
      "Document[H1[0] P[1 2] H2[3 4] P[5 6] P[7] P[8] P[9]]",
    );

    history.execute(untag(false), doc);
    expect(doc.structureEdits()).toEqual([]);
    expect(doc.structure(0).block(mcid)!.type).toBe("LI");
    history.undo(doc);
    expect(doc.structure(0).block(mcid)!.type).toBe("H2");
    history.undo(doc);
    history.undo(doc);
    expect(doc.structureEdits()).toEqual([]);
  });

  test("keeps an item's body read in a language of its own as a Span", async () => {
    const text = (tag: string, mcid: number, y: number, words: string) =>
      `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
    const element = (
      num: number,
      type: string,
      parent: number,
      kids: string,
      rest = "",
    ) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${kids}${rest} >>`,
    });
    const doc = await open(
      taggedPagePdf(
        text("Lbl", 0, 700, "1.") +
          text("LBody", 1, 700, "One") +
          text("Lbl", 2, 680, "2.") +
          text("LBody", 3, 680, "Deux"),
        [
          element(10, "L", DOCUMENT, "[11 0 R 14 0 R]"),
          element(11, "LI", 10, "[12 0 R 13 0 R]"),
          element(12, "Lbl", 11, "0"),
          element(13, "LBody", 11, "1"),
          element(14, "LI", 10, "[15 0 R 16 0 R]"),
          element(15, "Lbl", 14, "2"),
          element(16, "LBody", 14, "3", " /Lang (fr-FR)"),
        ],
        [10],
        [12, 13, 15, 16],
      ),
    );
    new HistoryStack().execute(
      new SetFileListUntaggedCommand({ key: "10", untagged: true }),
      doc,
    );
    const pdf = await saved(doc);
    expect(shape(pdf, DOCUMENT)).toBe("Document[P[0 1] P[2 Span[3]]]");
    const [span] = elementsOf(pdf, DOCUMENT, "Span");
    const lang = pdf.resolve(pdf.objectBody(span)!, "Lang");
    expect(lang && decodeTextString(lang.trim())).toBe("fr-FR");
  });

  test("keeps an item's body holding more than marked content as a Span", async () => {
    const text = (
      tag: string,
      mcid: number,
      x: number,
      y: number,
      words: string,
    ) =>
      `/${tag} <</MCID ${mcid}>> BDC BT /F1 12 Tf ${x} ${y} Td (${words}) Tj ET EMC\n`;
    const element = (
      num: number,
      type: string,
      parent: number,
      kids: string,
    ) => ({
      num,
      body: `<< /Type /StructElem /S /${type} /P ${parent} 0 R /Pg 3 0 R /K ${kids} >>`,
    });
    const doc = await open(
      taggedPagePdf(
        text("Lbl", 0, 72, 700, "1.") +
          text("Span", 1, 90, 700, "One") +
          text("Lbl", 2, 72, 680, "2.") +
          text("LBody", 3, 90, 680, "Two"),
        [
          element(10, "L", DOCUMENT, "[11 0 R 15 0 R]"),
          element(11, "LI", 10, "[12 0 R 13 0 R]"),
          element(12, "Lbl", 11, "0"),
          element(13, "LBody", 11, "[14 0 R]"),
          element(14, "Span", 13, "1"),
          element(15, "LI", 10, "[16 0 R 17 0 R]"),
          element(16, "Lbl", 15, "2"),
          element(17, "LBody", 15, "3"),
        ],
        [10],
        [12, 14, 16, 17],
      ),
    );
    new HistoryStack().execute(
      new SetFileListUntaggedCommand({ key: "10", untagged: true }),
      doc,
    );
    expect(shape(await saved(doc), DOCUMENT)).toBe(
      "Document[P[0 Span[Span[1]]] P[2 3]]",
    );
  });
});
