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
import { SetTableCellsCommand } from "@editor/tools/pdfTextEditor/commands/SetTableCellsCommand";
import { RetagBlockCommand } from "@editor/tools/pdfTextEditor/commands/RetagBlockCommand";
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import { TagTextCommand } from "@editor/tools/pdfTextEditor/commands/TagTextCommand";
import { writeTable } from "@editor/tools/pdfTextEditor/pdfdoc/passes/tableElements";
import {
  canTagTable,
  TagTableCommand,
} from "@editor/tools/pdfTextEditor/commands/TagTableCommand";
import { RestoreTableCommand } from "@editor/tools/pdfTextEditor/commands/RestoreTableCommand";
import { UntagTableCommand } from "@editor/tools/pdfTextEditor/commands/UntagTableCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  headerTags,
  placeCells,
  tableHeaders,
  type CellTag,
} from "@editor/tools/pdfTextEditor/model/tableTags";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { readFileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { detectTables } from "@editor/tools/pdfTextEditor/util/tableDetection";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const FIXTURES = path.resolve(__dirname, "../../../tests/test-fixtures");
/** Shared by both data cells, as some producers share one attribute object. */
const SHARED_ATTRIBUTES = 20;

/**
 * A 2 by 2 table: a header spanning both columns over two data cells, the
 * header in a THead and the data row directly in the Table. `south` puts
 * that cell's text in a child Span, or in a child P with the cell's /Lang;
 * `after` adds an untagged line under the table and a tagged P after it;
 * `tableLang` gives the Table a /Lang its cells inherit.
 */
function taggedTablePdf({
  south = "content",
  after = false,
  tableLang = null,
}: {
  south?: "content" | "span" | "paragraph";
  after?: boolean;
  tableLang?: string | null;
} = {}): Uint8Array {
  const southChild =
    south === "content"
      ? null
      : {
          num: 17,
          body: `<< /Type /StructElem /S /${south === "span" ? "Span" : "P"} /P 16 0 R /Pg 3 0 R /K 2 >>`,
        };
  const southKids = southChild ? "17 0 R" : "2";
  const southLang = south === "paragraph" ? " /Lang (de-DE)" : "";
  const slots = `12 0 R 15 0 R ${southChild ? "17" : "16"} 0 R${after ? " 18 0 R" : ""}`;
  const cell = (mcid: number, x: number, y: number, text: string) =>
    `/TD <</MCID ${mcid}>> BDC BT /F1 12 Tf ${x} ${y} Td (${text}) Tj ET EMC\n`;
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
          cell(0, 72, 700, "Quarterly revenue") +
            cell(1, 72, 680, "North") +
            cell(2, 200, 680, "South") +
            (after
              ? "BT /F1 12 Tf 200 660 Td (Untagged footnote) Tj ET\n" +
                "/P <</MCID 3>> BDC BT /F1 12 Tf 72 640 Td (Closing remarks) Tj ET EMC\n"
              : ""),
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 7,
        body: `<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [${slots}]] >> /ParentTreeNextKey 1 >>`,
      },
      {
        num: 8,
        body: `<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R${after ? " 18 0 R" : ""}] >>`,
      },
      ...(after
        ? [
            {
              num: 18,
              body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 3 >>",
            },
          ]
        : []),
      ...(southChild ? [southChild] : []),
      {
        num: 9,
        body: `<< /Type /StructElem /S /Table /P 8 0 R /K [10 0 R 14 0 R]${tableLang ? ` /Lang (${tableLang})` : ""} >>`,
      },
      {
        num: 10,
        body: "<< /Type /StructElem /S /THead /P 9 0 R /K [11 0 R] >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /TR /P 10 0 R /K [12 0 R] >>",
      },
      {
        num: 12,
        body: "<< /Type /StructElem /S /TH /P 11 0 R /Pg 3 0 R /K 0 /A << /O /Table /Scope /Column /ColSpan 2 >> >>",
      },
      {
        num: 14,
        body: "<< /Type /StructElem /S /TR /P 9 0 R /K [15 0 R 16 0 R] >>",
      },
      {
        num: 15,
        body: `<< /Type /StructElem /S /TD /P 14 0 R /Pg 3 0 R /K 1 /A ${SHARED_ATTRIBUTES} 0 R >>`,
      },
      {
        num: 16,
        body: `<< /Type /StructElem /S /TD /P 14 0 R /Pg 3 0 R /K ${southKids}${southLang} /A [${SHARED_ATTRIBUTES} 0 R 21 0 R] >>`,
      },
      { num: SHARED_ATTRIBUTES, body: "<< /O /Table /Headers [(h1)] >>" },
      { num: 21, body: "<< /O /Layout /Placement /Block >>" },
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

async function savedBytes(doc: EditorDocument): Promise<Uint8Array> {
  const blob = await exportToBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

function mcidOf(doc: EditorDocument, text: string): number {
  const run = doc.page(0).runs.find((r) => r.text.includes(text));
  const mcid = run?.snapshot().mcid;
  if (mcid === undefined) throw new Error(`no tagged run with "${text}"`);
  return mcid;
}

const TH_ROW: CellTag = { type: "TH", scope: "Row" };

/** A table whose header row is on page 1 and whose data row is on page 2. */
function twoPageTablePdf(): Uint8Array {
  const page = (num: number, content: number, key: number) => ({
    num,
    body:
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /StructParents ${key} ` +
      "/Resources << /Font << /F1 5 0 R >> >> >>",
  });
  const text = (mcid: number, y: number, words: string) =>
    `/TD <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R 30 0 R] /Count 2 >>" },
      page(3, 4, 0),
      { num: 4, body: streamBody("", text(0, 700, "Region")) },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      page(30, 31, 1),
      { num: 31, body: streamBody("", text(0, 700, "North")) },
      {
        num: 7,
        body: "<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [12 0 R] 1 [15 0 R]] >> /ParentTreeNextKey 2 >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R] >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /Table /P 8 0 R /K [11 0 R 14 0 R] >>",
      },
      {
        num: 11,
        body: "<< /Type /StructElem /S /TR /P 9 0 R /K [12 0 R] >>",
      },
      {
        num: 12,
        body: "<< /Type /StructElem /S /TH /P 11 0 R /Pg 3 0 R /K 0 /A << /O /Table /Scope /Column >> >>",
      },
      {
        num: 14,
        body: "<< /Type /StructElem /S /TR /P 9 0 R /K [15 0 R] >>",
      },
      {
        num: 15,
        body: "<< /Type /StructElem /S /TD /P 14 0 R /Pg 30 0 R /K 0 >>",
      },
    ],
    1,
  );
}

/** The /S of the Document element's kids, with the page each is drawn on. */
function documentKids(pdf: RawPdf): string[] {
  const catalog = pdf.objectBody(pdf.rootNum)!;
  const root = pdf.objectBody(pdf.dictRef(catalog, "StructTreeRoot")!)!;
  const document = pdf.objectBody(pdf.dictRef(root, "K")!)!;
  return elementKids(pdf, document)!.map((kid) => {
    const body = pdf.objectBody(referencedObject(kid)!)!;
    return pdf.dictName(body, "S")!;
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

describe("table grid", () => {
  test("lays cells out past the spans of rows above", () => {
    const grid = placeCells([
      [
        { rowSpan: 2, colSpan: 1 },
        { rowSpan: 1, colSpan: 2 },
      ],
      [
        { rowSpan: 1, colSpan: 1 },
        { rowSpan: 1, colSpan: 1 },
      ],
    ]);
    expect(grid.rows).toBe(2);
    expect(grid.cols).toBe(3);
    expect(grid.cells.map(({ row, col }) => [row, col])).toEqual([
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ]);
  });

  test("a header row and column share the corner, which heads its column", () => {
    const cells = placeCells([
      [
        { rowSpan: 1, colSpan: 1, type: "TD" as const, scope: null },
        { rowSpan: 1, colSpan: 1, type: "TD" as const, scope: null },
      ],
      [
        { rowSpan: 1, colSpan: 1, type: "TD" as const, scope: null },
        { rowSpan: 1, colSpan: 1, type: "TD" as const, scope: null },
      ],
    ]).cells;
    const tags = headerTags(cells, { row: true, column: true });
    expect([...tags]).toEqual([
      [0, { type: "TH", scope: "Column" }],
      [1, { type: "TH", scope: "Column" }],
      [2, { type: "TH", scope: "Row" }],
    ]);
    const tagged = cells.map((cell, i) => ({ ...cell, ...tags.get(i) }));
    expect(tableHeaders(tagged)).toEqual({ row: true, column: true });
  });
});

describe("reading tagged tables", () => {
  test("reads the grid through row groups, with spans and scopes", async () => {
    const structure = await readFileStructure(taggedTablePdf());
    const table = structure!.tables.get("9")!;
    expect(table.rows).toBe(2);
    expect(table.cols).toBe(2);
    expect(table.address).toEqual({ pageIndex: 0, mcid: 0 });
    expect(table.cells).toEqual([
      {
        key: "12",
        row: 0,
        col: 0,
        rowSpan: 1,
        colSpan: 2,
        type: "TH",
        scope: "Column",
      },
      {
        key: "15",
        row: 1,
        col: 0,
        rowSpan: 1,
        colSpan: 1,
        type: "TD",
        scope: null,
      },
      {
        key: "16",
        row: 1,
        col: 1,
        rowSpan: 1,
        colSpan: 1,
        type: "TD",
        scope: null,
      },
    ]);
    expect(structure!.tableCells.get("16")).toEqual({
      table: "9",
      cell: "16",
    });
  });

  test("finds the table and cell holding selected text", async () => {
    const doc = await open(taggedTablePdf());
    const table = doc.table(0, mcidOf(doc, "South"))!;
    expect(table.added).toBe(false);
    expect(table.cannotEdit).toBeNull();
    expect(table.cells[table.cell!].key).toBe("16");
    expect(tableHeaders(table.cells)).toEqual({ row: true, column: false });
  });
});

describe("editing tagged tables", () => {
  test("saves a cell made a row header as its /S and /Scope, leaving the shared attributes alone", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "North");
    history.execute(
      new SetTableCellsCommand({
        pageIndex: 0,
        mcid,
        tags: new Map([["15", TH_ROW]]),
      }),
      doc,
    );
    expect(doc.table(0, mcid)!.cells[1]).toMatchObject(TH_ROW);

    const bytes = await savedBytes(doc);
    const structure = await readFileStructure(bytes);
    expect(structure!.tables.get("9")!.cells[1]).toMatchObject(TH_ROW);
    const pdf = (await RawPdf.parse(bytes))!;
    expect(pdf.objectBody(SHARED_ATTRIBUTES)).toContain("/Headers [(h1)]");
    expect(pdf.objectBody(SHARED_ATTRIBUTES)).not.toContain("Scope");
    expect(pdf.objectBody(16)).toContain(`${SHARED_ATTRIBUTES} 0 R`);
    // The copy keeps what the shared object said besides the scope.
    expect(pdf.objectBody(15)).toContain("/Headers [(h1)]");
  });

  test("a data cell drops the scope a header had", async () => {
    const doc = await open(taggedTablePdf());
    new SetTableCellsCommand({
      pageIndex: 0,
      mcid: mcidOf(doc, "Quarterly"),
      tags: new Map([["12", { type: "TD", scope: null }]]),
    }).apply(doc);
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    const header = pdf.objectBody(12)!;
    expect(pdf.dictName(header, "S")).toBe("TD");
    expect(header).not.toContain("Scope");
    expect(header).toContain("/ColSpan 2");
  });

  test("undo puts the cell back and leaves nothing to save", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "North");
    history.execute(
      new SetTableCellsCommand({
        pageIndex: 0,
        mcid,
        tags: new Map([["15", TH_ROW]]),
      }),
      doc,
    );
    history.undo(doc);
    expect(doc.table(0, mcid)!.cells[1]).toMatchObject({
      type: "TD",
      scope: null,
    });
    expect(doc.structureEdits()).toEqual([]);
  });
});

describe("tagging an untagged table", () => {
  async function openTableSample() {
    const doc = await open(
      new Uint8Array(await readFile(path.join(FIXTURES, "table-sample.pdf"))),
    );
    const runs = doc.page(0).runs.map((run) => run.snapshot());
    const [table] = detectTables(runs, 0);
    return { doc, table };
  }

  test("saves a Table of rows and cells holding each cell's text, the first row headers", async () => {
    const { doc, table } = await openTableSample();
    expect(canTagTable(doc, 0, table)).toBe(true);
    new TagTableCommand({ pageIndex: 0, table }).apply(doc);

    const firstCell = table.cells.find((cell) => cell.runIds.length > 0)!;
    const run = doc.page(0).findRun(firstCell.runIds[0])!;
    const view = doc.table(0, run.snapshot().mcid!)!;
    expect(view.added).toBe(true);
    expect(view.rows).toBe(table.rows);

    const bytes = await savedBytes(doc);
    const structure = await readFileStructure(bytes);
    const [saved] = [...structure!.tables.values()];
    expect(saved.rows).toBe(table.rows);
    expect(saved.cols).toBe(table.cols);
    expect(saved.cells).toHaveLength(table.cells.length);
    for (const cell of saved.cells) {
      expect(cell.type).toBe(cell.row === 0 ? "TH" : "TD");
      expect(cell.scope).toBe(cell.row === 0 ? "Column" : null);
    }
    // Every cell's text is owned by its cell once saved.
    const reopened = await open(bytes);
    for (const cell of table.cells.filter((c) => c.runIds.length > 0)) {
      const text = doc.page(0).findRun(cell.runIds[0])!.text.trim();
      const inFile = reopened.table(0, mcidOf(reopened, text))!;
      expect(inFile.added).toBe(false);
      expect(inFile.cells[inFile.cell!]).toMatchObject({
        row: cell.row,
        col: cell.col,
      });
    }
  });

  test("header changes on a table the session tagged are saved with it", async () => {
    const { doc, table } = await openTableSample();
    new TagTableCommand({ pageIndex: 0, table }).apply(doc);
    const run = doc.page(0).findRun(table.cells[0].runIds[0])!;
    const mcid = run.snapshot().mcid!;
    const view = doc.table(0, mcid)!;
    const tags = new Map<string, CellTag>();
    for (const [index, tag] of headerTags(view.cells, {
      row: false,
      column: true,
    })) {
      tags.set(view.cells[index].key, tag);
    }
    new SetTableCellsCommand({ pageIndex: 0, mcid, tags }).apply(doc);

    const structure = await readFileStructure(await savedBytes(doc));
    const [saved] = [...structure!.tables.values()];
    for (const cell of saved.cells) {
      expect(cell.type).toBe(cell.col === 0 ? "TH" : "TD");
    }
  });

  test("undo leaves the text untagged", async () => {
    const { doc, table } = await openTableSample();
    const history = new HistoryStack();
    history.execute(new TagTableCommand({ pageIndex: 0, table }), doc);
    history.undo(doc);
    const run = doc.page(0).findRun(table.cells[0].runIds[0])!;
    const mcid = run.snapshot().mcid;
    expect(mcid === undefined || doc.table(0, mcid) === null).toBe(true);
    expect(doc.structureEdits()).toEqual([]);
  });
});

describe("the tagged sample's tables", () => {
  const TABLES_PAGE = 3;

  async function openTablesPage() {
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(path.join(FIXTURES, "tagged-sample.pdf"))),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(TABLES_PAGE));
    const runOf = (text: string) => {
      const run = doc.page(TABLES_PAGE).runs.find((r) => r.text.includes(text));
      if (!run) throw new Error(`no run with "${text}"`);
      return run.snapshot();
    };
    return { doc, runOf };
  }

  test("reads the tagged table with its headers, span and unscoped corner", async () => {
    const { doc, runOf } = await openTablesPage();
    const table = doc.table(TABLES_PAGE, runOf("$4.2M").mcid!)!;
    expect(table.rows).toBe(4);
    expect(table.cols).toBe(3);
    expect(tableHeaders(table.cells)).toEqual({ row: true, column: true });
    expect(table.cells[0]).toMatchObject({ type: "TH", scope: null });
    expect(table.cells.at(-1)).toMatchObject({
      row: 3,
      col: 1,
      colSpan: 2,
      type: "TD",
    });
  });

  test("offers the untagged headcount grid as a table to tag", async () => {
    const { doc, runOf } = await openTablesPage();
    const run = runOf("Engineering");
    const runs = doc.page(TABLES_PAGE).runs.map((r) => r.snapshot());
    const table = detectTables(runs, TABLES_PAGE).find((t) =>
      t.cells.some((cell) => cell.runIds.includes(run.id)),
    )!;
    expect([table.rows, table.cols]).toEqual([4, 3]);
    expect(canTagTable(doc, TABLES_PAGE, table)).toBe(true);
  });

  test("tags the grid as a table after Tag all made its text paragraphs", async () => {
    const { doc, runOf } = await openTablesPage();
    new TagPageContentCommand({ pageIndex: TABLES_PAGE }).apply(doc);
    const run = runOf("Engineering");
    expect(doc.structure(TABLES_PAGE).block(run.mcid!)!.type).toBe("P");
    const runs = doc.page(TABLES_PAGE).runs.map((r) => r.snapshot());
    const table = detectTables(runs, TABLES_PAGE).find((t) =>
      t.cells.some((cell) => cell.runIds.includes(run.id)),
    )!;
    expect(canTagTable(doc, TABLES_PAGE, table)).toBe(true);
    new TagTableCommand({ pageIndex: TABLES_PAGE, table }).apply(doc);

    const structure = await readFileStructure(await savedBytes(doc));
    const tables = [...structure!.tables.values()];
    expect(tables).toHaveLength(2);
    expect(tables[1].cells.filter((cell) => cell.type === "TH")).toHaveLength(
      3,
    );
    const blocks = structure!.blocks.filter((b) => b.pageIndex === TABLES_PAGE);
    expect(
      blocks.some((b) => b.type === "P" && b.mcids.includes(run.mcid!)),
    ).toBe(false);
  });
});

describe("untagging tables", () => {
  test("replaces the file's table with a paragraph per cell, in its place", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "South");
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    expect(doc.table(0, mcid)).toBeNull();
    expect(doc.structure(0).block(mcid)!.type).toBe("P");

    const bytes = await savedBytes(doc);
    const pdf = (await RawPdf.parse(bytes))!;
    expect(documentKids(pdf)).toEqual(["P", "P", "P"]);
    expect((await readFileStructure(bytes))!.tables.size).toBe(0);
    // The layout attributes stay; only the table's own go.
    expect(pdf.objectBody(16)).toContain("21 0 R");
    expect(pdf.objectBody(16)).not.toContain(`${SHARED_ATTRIBUTES} 0 R`);
    expect(pdf.objectBody(12)).not.toContain("Scope");
  });

  test("a former cell can be retagged once its table is untagged", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "Quarterly");
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H2" }),
      doc,
    );
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    expect(documentKids(pdf)).toEqual(["H2", "P", "P"]);
  });

  test("undo puts the file's table back", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "South");
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    history.undo(doc);
    expect(doc.table(0, mcid)!.key).toBe("9");
    expect(doc.structureEdits()).toEqual([]);
  });

  test("putting the file's table back drops retags of its cells, and undo returns them", async () => {
    const doc = await open(taggedTablePdf());
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "Quarterly");
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H2" }),
      doc,
    );
    const untagged = doc.untaggedFileTable(0, mcid)!;
    expect(untagged).toEqual({ key: "9", rows: 2, cols: 2 });

    history.execute(
      new RestoreTableCommand({ pageIndex: 0, key: untagged.key }),
      doc,
    );
    expect(doc.table(0, mcid)!.cells[0]).toMatchObject({ type: "TH" });
    expect(doc.structureEdits()).toEqual([]);

    history.undo(doc);
    expect(doc.structure(0).block(mcid)!.type).toBe("H2");
  });

  test("keeps a caption, in the table's place after its cells", async () => {
    const doc = await EditorDocument.open(
      new Uint8Array(await readFile(path.join(FIXTURES, "tagged-sample.pdf"))),
    );
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(3));
    const run = doc.page(3).runs.find((r) => r.text.includes("$4.2M"))!;
    new UntagTableCommand({
      pageIndex: 3,
      mcid: run.snapshot().mcid!,
    }).apply(doc);
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    const kids = documentKids(pdf);
    const caption = kids.indexOf("Caption");
    expect(kids.includes("Table")).toBe(false);
    expect(kids.slice(caption - 11, caption)).toEqual(Array(11).fill("P"));
  });

  test("a table the session tagged leaves its text untagged, and undo tags it again", async () => {
    const doc = await open(
      new Uint8Array(await readFile(path.join(FIXTURES, "table-sample.pdf"))),
    );
    const [table] = detectTables(
      doc.page(0).runs.map((run) => run.snapshot()),
      0,
    );
    const history = new HistoryStack();
    history.execute(new TagTableCommand({ pageIndex: 0, table }), doc);
    const run = doc.page(0).findRun(table.cells[0].runIds[0])!;
    const mcid = run.snapshot().mcid!;
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    expect(run.snapshot().mcid).toBeUndefined();
    expect(doc.structureEdits()).toEqual([]);
    history.undo(doc);
    expect(doc.table(0, mcid)!.added).toBe(true);
  });
});

describe("a table switched to text", () => {
  test("keeps its cells from being made decorative or split while it may be put back", async () => {
    const doc = await open(taggedTablePdf());
    const mcid = mcidOf(doc, "South");
    new UntagTableCommand({ pageIndex: 0, mcid }).apply(doc);
    const structure = doc.structure(0);
    expect(structure.cannotRetag(mcid)).toBeNull();
    expect(structure.cannotMarkDecorative(mcid)).toBe("not-content");
    expect(structure.canSplit(structure.element(mcid)!)).toBe(false);
  });

  test("makes a cell holding a Span a paragraph that keeps it, and saves its retag", async () => {
    const doc = await open(taggedTablePdf({ south: "span" }));
    const history = new HistoryStack();
    const mcid = mcidOf(doc, "South");
    history.execute(new UntagTableCommand({ pageIndex: 0, mcid }), doc);
    expect(doc.structure(0).block(mcid)!.type).toBe("P");
    history.execute(
      new RetagBlockCommand({ pageIndex: 0, mcid, type: "H3" }),
      doc,
    );
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    expect(documentKids(pdf)).toEqual(["P", "P", "H3"]);
    expect(pdf.dictRef(pdf.objectBody(17)!, "P")).toBe(16);
  });

  test("gives the cell's language to the paragraph it wraps", async () => {
    const doc = await open(taggedTablePdf({ south: "paragraph" }));
    new UntagTableCommand({
      pageIndex: 0,
      mcid: mcidOf(doc, "South"),
    }).apply(doc);
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    expect(documentKids(pdf)).toEqual(["P", "P", "P"]);
    expect(pdf.objectBody(17)).toContain("/Lang (de-DE)");
  });

  test("places text tagged under it after its paragraphs", async () => {
    const doc = await open(taggedTablePdf({ after: true }));
    new UntagTableCommand({
      pageIndex: 0,
      mcid: mcidOf(doc, "South"),
    }).apply(doc);
    const footnote = doc
      .page(0)
      .runs.find((run) => run.text.includes("footnote"))!;
    new TagTextCommand({ pageIndex: 0, runId: footnote.id, as: "Note" }).apply(
      doc,
    );
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    expect(documentKids(pdf)).toEqual(["P", "P", "P", "Note", "P"]);
  });
});

describe("writing a table the session tagged", () => {
  test("writes no row that every cell spans over, and counts spans in the rows it writes", async () => {
    const pdf = (await RawPdf.parse(taggedTablePdf()))!;
    const bodies = new Map<number, string>();
    const slots: string[] = [];
    const cell = (row: number, col: number, rowSpan: number, mcid: number) => ({
      row,
      col,
      rowSpan,
      colSpan: 1,
      type: "TD" as const,
      scope: null,
      mcid,
    });
    writeTable(
      pdf,
      bodies,
      100,
      8,
      3,
      {
        rows: 3,
        cols: 2,
        cells: [cell(0, 0, 2, 10), cell(0, 1, 3, 11), cell(2, 0, 1, 12)],
      },
      slots,
    );
    const rows = [...bodies.values()].filter((body) => body.includes("/S /TR"));
    expect(rows).toHaveLength(2);
    const spanOf = (mcid: number) => {
      const body = [...bodies.values()].find((b) => b.includes(`/K ${mcid} `));
      return body?.match(/\/RowSpan (\d+)/)?.[1] ?? "1";
    };
    expect([spanOf(10), spanOf(11), spanOf(12)]).toEqual(["1", "2", "1"]);
  });
});

describe("files that stretch the table model", () => {
  test("clips spans to the table, so a huge /RowSpan or /ColSpan cannot hang the open", () => {
    const grid = placeCells([[{ rowSpan: 1e9, colSpan: 1e9 }], []]);
    expect(grid.cells[0]).toMatchObject({ rowSpan: 2, colSpan: 1000 });
    expect(grid.rows).toBe(2);
  });

  test("keeps the table's language on its cells when it is switched to text", async () => {
    const doc = await open(taggedTablePdf({ tableLang: "fr-FR" }));
    new UntagTableCommand({
      pageIndex: 0,
      mcid: mcidOf(doc, "South"),
    }).apply(doc);
    const pdf = (await RawPdf.parse(await savedBytes(doc)))!;
    for (const num of [12, 15, 16]) {
      expect(pdf.objectBody(num)).toContain("/Lang (fr-FR)");
    }
  });

  test("refreshes the other page a table spans when its cells change", async () => {
    const doc = await EditorDocument.open(twoPageTablePdf());
    opened.push(doc);
    for (const index of [0, 1]) PdfiumTextReader.populate(doc, doc.page(index));
    doc.structure(1);
    const before = doc.page(1).revision;
    const mcid = doc.page(0).runs[0].snapshot().mcid!;
    new SetTableCellsCommand({
      pageIndex: 0,
      mcid,
      tags: new Map([["15", TH_ROW]]),
    }).apply(doc);
    expect(doc.page(1).revision).toBeGreaterThan(before);
    const untagged = doc.page(1).revision;
    new UntagTableCommand({ pageIndex: 0, mcid }).apply(doc);
    expect(doc.page(1).revision).toBeGreaterThan(untagged);
  });
});
