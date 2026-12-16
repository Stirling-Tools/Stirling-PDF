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
import { SetReadingOrderCommand } from "@editor/tools/pdfTextEditor/commands/SetReadingOrderCommand";
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import { TagTextRangeCommand } from "@editor/tools/pdfTextEditor/commands/TagTextRangeCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  canMoveUnit,
  type ReadingUnit,
} from "@editor/tools/pdfTextEditor/model/readingOrder";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { applyStructureEdits } from "@editor/tools/pdfTextEditor/pdfdoc/passes/applyStructureEdits";
import { longestInOrder } from "@editor/tools/pdfTextEditor/pdfdoc/passes/orderElements";
import { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { readFileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const CONTENT =
  "/H1 <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (Title) Tj ET EMC\n" +
  "/P <</MCID 1>> BDC BT /F1 12 Tf 72 680 Td (First) Tj ET EMC\n" +
  "/P <</MCID 2>> BDC BT /F1 12 Tf 72 660 Td (Second) Tj ET EMC\n" +
  "/P <</MCID 3>> BDC BT /F1 12 Tf 72 640 Td (Cell) Tj ET EMC\n" +
  "/LBody <</MCID 4>> BDC BT /F1 12 Tf 72 620 Td (Item) Tj ET EMC\n" +
  "/P <</MCID 5>> BDC BT /F1 12 Tf 72 600 Td (Last) Tj ET EMC\n";

/**
 * Document [H1 (8), Sect /Lang fr [P (10), P (11)], Table (12) > TR > TD > P
 * (15), L (16) > LI > LBody (18), P (19)].
 */
function layeredPdf(): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> /Lang (en) >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      { num: 4, body: streamBody("", CONTENT) },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 20 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R 12 0 R 16 0 R 19 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /H1 /P 7 0 R /Pg 3 0 R /K 0 >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /Sect /P 7 0 R /Lang (fr) /K [10 0 R 11 0 R] >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 9 0 R /Pg 3 0 R /K 1 >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /P /P 9 0 R /Pg 3 0 R /K 2 >>",
      },
      {
        num: 12,
        body: "<< /Type /StructElem /S /Table /P 7 0 R /K 13 0 R >>",
      },
      { num: 13, body: "<< /Type /StructElem /S /TR /P 12 0 R /K 14 0 R >>" },
      { num: 14, body: "<< /Type /StructElem /S /TD /P 13 0 R /K 15 0 R >>" },
      {
        num: 15,
        body: "<< /Type /StructElem /S /P /P 14 0 R /Pg 3 0 R /K 3 >>",
      },
      { num: 16, body: "<< /Type /StructElem /S /L /P 7 0 R /K 17 0 R >>" },
      { num: 17, body: "<< /Type /StructElem /S /LI /P 16 0 R /K 18 0 R >>" },
      {
        num: 18,
        body: "<< /Type /StructElem /S /LBody /P 17 0 R /Pg 3 0 R /K 4 >>",
      },
      {
        num: 19,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 5 >>",
      },
      {
        num: 20,
        body: "<< /Nums [0 [8 0 R 10 0 R 11 0 R 15 0 R 18 0 R 19 0 R]] >>",
      },
    ],
    1,
  );
}

/**
 * Document [P (8), Sect (9) holding text itself and P (10), P (11)]: the
 * section's own text cannot move.
 */
function fixedSectionPdf(): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> >>",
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
          "/P <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (Alpha) Tj ET EMC\n" +
            "/Sect <</MCID 1>> BDC BT /F1 12 Tf 72 680 Td (Section) Tj ET EMC\n" +
            "/P <</MCID 2>> BDC BT /F1 12 Tf 72 660 Td (Child) Tj ET EMC\n" +
            "/P <</MCID 3>> BDC BT /F1 12 Tf 72 640 Td (Beta) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 12 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R 11 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 0 >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /Sect /P 7 0 R /Pg 3 0 R /K [1 10 0 R] >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 9 0 R /Pg 3 0 R /K 2 >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 3 >>",
      },
      { num: 12, body: "<< /Nums [0 [8 0 R 9 0 R 10 0 R 11 0 R]] >>" },
    ],
    1,
  );
}

/** Document [P (8) reading `first` then `second` on one line, P (9) reading "Next"]. */
function paragraphsPdf(first: string, second: string): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> >>",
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
          `/P <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (${first} ${second}) Tj ET EMC\n` +
            "/P <</MCID 1>> BDC BT /F1 12 Tf 72 660 Td (Next) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 10 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 0 >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 1 >>",
      },
      { num: 10, body: "<< /Nums [0 [8 0 R 9 0 R]] >>" },
    ],
    1,
  );
}

/** Document [P (8) "Name", Form (9) holding a text field's widget (11), P (10) "Next"]. */
function formPdf(): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> /AcroForm << /Fields [11 0 R] >> >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Annots [11 0 R] /Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "/P <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (Name) Tj ET EMC\n" +
            "/P <</MCID 1>> BDC BT /F1 12 Tf 72 640 Td (Next) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 12 0 R /ParentTreeNextKey 2 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R 10 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 0 >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /Form /P 7 0 R /Pg 3 0 R /K [<< /Type /OBJR /Obj 11 0 R >>] >>",
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 1 >>",
      },
      {
        num: 11,
        body: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [72 670 272 690] /F 4 /P 3 0 R /StructParent 1 >>",
      },
      { num: 12, body: "<< /Nums [0 [8 0 R 10 0 R] 1 9 0 R] >>" },
    ],
    1,
  );
}

/** The page's units by key, in the order the tree reads them. */
async function unitOrder(bytes: Uint8Array): Promise<string[]> {
  const structure = await readFileStructure(bytes);
  const units: string[] = [];
  for (const { unit } of structure!.blocks) {
    if (unit !== null && !units.includes(unit)) units.push(unit);
  }
  return units;
}

async function objectBody(bytes: Uint8Array, num: number): Promise<string> {
  const pdf = await RawPdf.parse(bytes);
  return pdf!.objectBody(num)!;
}

function order(mcids: number[]) {
  return [
    {
      pageIndex: 0,
      mcid: mcids[0],
      decorative: false,
      order: mcids.map((mcid) => ({ mcid })),
    },
  ];
}

describe("reading units", () => {
  test("a block moves alone in a section, and with its table or list in one", async () => {
    const structure = await readFileStructure(layeredPdf());
    const units = new Map(structure!.blocks.map((b) => [b.key, b.unit]));
    expect(units.get("8")).toBe("8");
    expect(units.get("10")).toBe("10");
    expect(units.get("15")).toBe("12");
    expect(units.get("17")).toBe("16");
    expect(await unitOrder(layeredPdf())).toEqual([
      "8",
      "10",
      "11",
      "12",
      "16",
      "19",
    ]);
  });
});

describe("orderElements", () => {
  test("an order the tree already has changes nothing", async () => {
    const bytes = layeredPdf();
    const out = await applyStructureEdits(bytes, order([0, 1, 2, 3, 4, 5]));
    expect(await unitOrder(out)).toEqual(await unitOrder(bytes));
  });

  test("moves only what is out of order", async () => {
    const out = await applyStructureEdits(
      layeredPdf(),
      order([0, 1, 2, 5, 3, 4]),
    );
    expect(await unitOrder(out)).toEqual(["8", "10", "11", "19", "12", "16"]);
    // The table and list kept their place; only the paragraph moved.
    expect(await objectBody(out, 7)).toContain(
      "/K [8 0 R 9 0 R 19 0 R 12 0 R 16 0 R]",
    );
  });

  test("a table moves whole, by any of its content", async () => {
    const out = await applyStructureEdits(
      layeredPdf(),
      order([3, 0, 1, 2, 4, 5]),
    );
    expect(await unitOrder(out)).toEqual(["12", "8", "10", "11", "16", "19"]);
    expect(await objectBody(out, 14)).toContain("/P 13 0 R");
  });

  test("a block moved to the start of a section is read before it, not in it", async () => {
    const out = await applyStructureEdits(
      layeredPdf(),
      order([0, 5, 1, 2, 3, 4]),
    );
    expect(await unitOrder(out)).toEqual(["8", "19", "10", "11", "12", "16"]);
    expect(await objectBody(out, 7)).toContain(
      "/K [8 0 R 19 0 R 9 0 R 12 0 R 16 0 R]",
    );
  });

  test("a block moved out of a section joins its new neighbour's parent and keeps its language", async () => {
    const out = await applyStructureEdits(
      layeredPdf(),
      order([0, 2, 3, 4, 5, 1]),
    );
    expect(await unitOrder(out)).toEqual(["8", "11", "12", "16", "19", "10"]);
    const moved = await objectBody(out, 10);
    expect(moved).toContain("/P 7 0 R");
    expect(moved).toContain("/Lang (fr)");
    expect(await objectBody(out, 9)).toContain("/K [11 0 R]");
  });

  test("a block moved into a section in another language keeps its own", async () => {
    const out = await applyStructureEdits(
      layeredPdf(),
      order([0, 1, 5, 2, 3, 4]),
    );
    expect(await unitOrder(out)).toEqual(["8", "10", "19", "11", "12", "16"]);
    const moved = await objectBody(out, 19);
    expect(moved).toContain("/P 9 0 R");
    expect(moved).toContain("/Lang (en)");
  });

  test("content no element owns fails the save", async () => {
    await expect(
      applyStructureEdits(layeredPdf(), order([0, 9])),
    ).rejects.toThrow(/no structure element owns/);
  });
});

describe("canMoveUnit", () => {
  const unit = (key: string, movable = true): ReadingUnit => ({
    key,
    role: "P",
    type: "P",
    mcids: [],
    widgets: [],
    movable,
  });
  const units = [unit("a"), unit("b"), unit("fixed", false), unit("c")];

  test.each([
    [0, 1, true],
    [1, 0, true],
    [1, 2, false],
    [0, 3, false],
    [3, 0, false],
    [2, 3, false],
    [1, 1, false],
    [3, 4, false],
  ])("from %i to %i: %s", (from, to, allowed) => {
    expect(canMoveUnit(units, from, to)).toBe(allowed);
  });
});

describe("longestInOrder", () => {
  test.each([
    [[], []],
    [
      [0, 1, 2],
      [0, 1, 2],
    ],
    [
      [2, 0, 1],
      [1, 2],
    ],
    [
      [0, 3, 1, 2],
      [0, 2, 3],
    ],
  ])("%j keeps %j", (values, kept) => {
    expect([...longestInOrder(values)].sort()).toEqual(kept);
  });
});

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

/** Each unit on the page as its type and its text. */
function reading(doc: EditorDocument): string[] {
  const textOf = new Map<number, string>();
  for (const run of doc.page(0).runs) {
    const { mcid } = run.snapshot();
    if (mcid !== undefined) textOf.set(mcid, run.text.trim());
  }
  return doc.readingOrder(0)!.map((unit) => {
    const text = unit.mcids.map((mcid) => textOf.get(mcid) ?? "").join(" ");
    return `${unit.type}: ${text}`.trim();
  });
}

function keysIn(doc: EditorDocument, order: string[]): string[] {
  const units = doc.readingOrder(0)!;
  return order.map((text) => {
    const at = reading(doc).indexOf(text);
    if (at < 0) throw new Error(`no unit reads "${text}"`);
    return units[at].key;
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

describe("EditorDocument.readingOrder", () => {
  test("reads the page unit by unit as the tree does", async () => {
    const doc = await open(layeredPdf());
    expect(reading(doc)).toEqual([
      "H1: Title",
      "P: First",
      "P: Second",
      "Table: Cell",
      "L: Item",
      "P: Last",
    ]);
  });

  test("saves the order set, and undo puts the tree's back", async () => {
    const doc = await open(layeredPdf());
    const history = new HistoryStack();
    const order = [
      "H1: Title",
      "P: Last",
      "P: First",
      "P: Second",
      "Table: Cell",
      "L: Item",
    ];
    history.execute(new SetReadingOrderCommand(0, keysIn(doc, order)), doc);
    expect(reading(doc)).toEqual(order);
    expect(await unitOrder(await savedBytes(doc))).toEqual([
      "8",
      "19",
      "10",
      "11",
      "12",
      "16",
    ]);

    history.undo(doc);
    expect(reading(doc)[1]).toBe("P: First");
    expect(doc.structureEdits().some((edit) => edit.order)).toBe(false);
  });

  test("keeps a unit that cannot move in its place, and every other on its side of it", async () => {
    const doc = await open(fixedSectionPdf());
    expect(reading(doc)).toEqual([
      "P: Alpha",
      "Sect: Section",
      "P: Child",
      "P: Beta",
    ]);
    expect(doc.readingOrder(0)!.map((unit) => unit.movable)).toEqual([
      true,
      false,
      true,
      true,
    ]);
    const history = new HistoryStack();
    const order = ["Sect: Section", "P: Alpha", "P: Beta", "P: Child"];
    history.execute(new SetReadingOrderCommand(0, keysIn(doc, order)), doc);
    const kept = ["P: Alpha", "Sect: Section", "P: Beta", "P: Child"];
    expect(reading(doc)).toEqual(kept);
    expect(reading(await open(await savedBytes(doc)))).toEqual(kept);
  });

  test.each([
    ["start", "Heading", "the body", ["H1: Heading", "P: the body", "P: Next"]],
    ["end", "The body", "Heading", ["P: The body", "H1: Heading", "P: Next"]],
  ])(
    "reads a heading split from the %s of a paragraph where the save puts it",
    async (_, first, second, expected) => {
      const doc = await open(paragraphsPdf(first, second));
      const run = doc.page(0).runs.find((r) => r.text.includes("Heading"))!;
      const start = run.text.indexOf("Heading");
      new HistoryStack().execute(
        new TagTextRangeCommand({
          pageIndex: 0,
          runId: run.id,
          start,
          end: start + "Heading".length,
          as: "H1",
        }),
        doc,
      );
      expect(reading(doc)).toEqual(expected);
      expect(reading(await open(await savedBytes(doc)))).toEqual(expected);
    },
  );

  test("reads a form field as a unit of its own, and saves it where it is moved", async () => {
    const doc = await open(formPdf());
    expect(reading(doc)).toEqual(["P: Name", "Form:", "P: Next"]);
    expect(doc.readingOrder(0)![1].widgets).toEqual([0]);
    expect(doc.layoutReadingOrder(0)).toEqual(
      doc.readingOrder(0)!.map((unit) => unit.key),
    );
    const order = ["Form:", "P: Next", "P: Name"];
    new HistoryStack().execute(
      new SetReadingOrderCommand(0, keysIn(doc, order)),
      doc,
    );
    expect(reading(doc)).toEqual(order);
    expect(reading(await open(await savedBytes(doc)))).toEqual(order);
  });

  test("orders the elements tagging adds, as the save places them", async () => {
    const doc = await open(
      buildClassicPdf(
        [
          { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
          { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
          {
            num: 3,
            body:
              "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
              "/Resources << /Font << /F1 5 0 R >> >> >>",
          },
          {
            num: 4,
            body: streamBody(
              "",
              "BT /F1 12 Tf 72 700 Td (One) Tj ET\n" +
                "BT /F1 12 Tf 72 600 Td (Two) Tj ET\n" +
                "BT /F1 12 Tf 72 500 Td (Three) Tj ET\n",
            ),
          },
          {
            num: 5,
            body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
          },
        ],
        1,
      ),
    );
    const history = new HistoryStack();
    history.execute(new TagPageContentCommand({ pageIndex: 0 }), doc);
    expect(reading(doc)).toEqual(["P: One", "P: Two", "P: Three"]);

    const order = ["P: Three", "P: One", "P: Two"];
    history.execute(new SetReadingOrderCommand(0, keysIn(doc, order)), doc);
    const reopened = await open(await savedBytes(doc));
    expect(reading(reopened)).toEqual(order);
  });
});
