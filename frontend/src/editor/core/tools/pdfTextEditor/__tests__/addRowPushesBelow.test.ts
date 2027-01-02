import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { InsertTableCommand } from "@editor/tools/pdfTextEditor/commands/InsertTableCommand";
import { ModifyTableCommand } from "@editor/tools/pdfTextEditor/commands/ModifyTableCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { TableModel } from "@editor/tools/pdfTextEditor/model/TableModel";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { adoptedTableModel } from "@editor/tools/pdfTextEditor/util/tableAdoption";
import { detectTables } from "@editor/tools/pdfTextEditor/util/tableDetection";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const LEFT = 72;
const TOP = 700;
const COL_WIDTH = 100;
const ROW = 20;
const ROWS = 4;
const TABLE_BOTTOM = TOP - ROWS * ROW;

const text = (x: number, y: number, words: string) =>
  `BT /F1 10 Tf ${x} ${y} Td (${words}) Tj ET`;
const box = (x: number, y: number, w: number, h: number) =>
  `0.8 0.9 1 rg ${x} ${y} ${w} ${h} re f 0 g`;

const CELLS = [
  ["Item", "Qty", "Price"],
  ["Widget 1", "10.10", "13.20"],
  ["Widget 2", "17.10", "20.20"],
  ["Widget 3", "24.10", "27.20"],
];

function drawnTable(
  x: number,
  top: number,
  colWidth = COL_WIDTH,
  rowHeight = ROW,
  cells = CELLS,
): string {
  const width = cells[0].length * colWidth;
  const height = cells.length * rowHeight;
  return [
    ...[0, 1, 2, 3, 4].map(
      (r) => `${x} ${top - r * rowHeight} ${width} 0.5 re f`,
    ),
    ...[...cells[0], ""].map(
      (_, c) => `${x + c * colWidth} ${top - height} 0.5 ${height} re f`,
    ),
    ...cells.flatMap((row, r) =>
      row.map((words, c) =>
        text(
          x + c * colWidth + 5,
          top - (r + 0.5) * rowHeight - ROW / 5,
          words,
        ),
      ),
    ),
  ].join("\n");
}

function pagePdf(content: string[], resources = "", form = ""): Uint8Array {
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
          `/Resources << /Font << /F1 5 0 R >> ${resources} >> >>`,
      },
      {
        num: 4,
        body: streamBody("", `${content.join("\n")}\n`),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      ...(form ? [{ num: 6, body: form }] : []),
    ],
    1,
  );
}

const opened: EditorDocument[] = [];

beforeAll(async () => {
  const wasm = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      String(url).endsWith(".wasm")
        ? new Response(wasm, {
            headers: { "Content-Type": "application/wasm" },
          })
        : new Response(null, { status: 404 }),
    ),
  );
});

afterEach(() => {
  for (const doc of opened.splice(0)) doc.dispose();
});

afterAll(() => vi.unstubAllGlobals());

async function open(bytes: Uint8Array): Promise<EditorDocument> {
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  PdfiumTextReader.populate(doc, doc.page(0));
  return doc;
}

async function saved(doc: EditorDocument): Promise<EditorDocument> {
  return open(new Uint8Array(await (await exportToBlob(doc)).arrayBuffer()));
}

function editDrawnTable(doc: EditorDocument): TableModel {
  const page = doc.page(0);
  const [table] = detectTables(
    page.runs.map((run) => run.snapshot()),
    0,
    {},
    page.rules,
  );
  const model = adoptedTableModel(doc.module, page, table);
  page.tables = [...page.tables, model];
  return model;
}

function insertTable(doc: EditorDocument, x = LEFT, y = TOP): TableModel {
  new InsertTableCommand({
    pageIndex: 0,
    x,
    y,
    width: 3 * COL_WIDTH,
    height: ROWS * ROW,
    rows: ROWS,
    cols: 3,
  }).apply(doc);
  return doc.page(0).tables.at(-1)!;
}

function addRow(
  doc: EditorDocument,
  model: TableModel,
  index = model.rows,
): HistoryStack {
  const history = new HistoryStack();
  history.execute(
    new ModifyTableCommand({ tableId: model.id, op: "add-row", index }),
    doc,
  );
  return history;
}

const heights = (doc: EditorDocument) => {
  const { runs, shapes, images } = doc.page(0);
  return new Map(
    [...runs, ...shapes, ...images].map((item) => [item.id, item.bounds.y]),
  );
};

const runWith = (doc: EditorDocument, words: string) =>
  doc.page(0).runs.find((run) => run.text.includes(words))!;
const heightOf = (doc: EditorDocument, words: string) =>
  runWith(doc, words).bounds.y;

/** How far each object still on the page moved down, leaving out those that stayed. */
function drops(before: Map<string, number>, doc: EditorDocument) {
  const moved = new Map<string, number>();
  for (const [id, y] of heights(doc)) {
    const drop = (before.get(id) ?? y) - y;
    if (Math.abs(drop) > 0.001) moved.set(id, Math.round(drop * 10) / 10);
  }
  return moved;
}

test("text under the table moves down by the height of an added row", async () => {
  const doc = await open(
    pagePdf([drawnTable(LEFT, TOP), text(LEFT, 600, "Note under the table")]),
  );
  const before = heightOf(doc, "Note");
  const model = editDrawnTable(doc);

  const history = addRow(doc, model);

  expect(model.rowEdges.at(-1)).toBeCloseTo(TABLE_BOTTOM - ROW, 0);
  expect(heightOf(doc, "Note")).toBeCloseTo(before - ROW, 1);
  expect(heightOf(await saved(doc), "Note")).toBeCloseTo(before - ROW, 1);

  history.undo(doc);
  expect(heightOf(doc, "Note")).toBeCloseTo(before, 3);
  expect(heightOf(await saved(doc), "Note")).toBeCloseTo(before, 3);
  history.redo(doc);
  expect(heightOf(doc, "Note")).toBeCloseTo(before - ROW, 1);
});

test("a row inserted higher up makes the same room, and each further row makes its own", async () => {
  const doc = await open(pagePdf([text(LEFT, 600, "Note under the table")]));
  const before = heightOf(doc, "Note");
  const model = insertTable(doc);

  addRow(doc, model, 1);
  expect(heightOf(doc, "Note")).toBeCloseTo(before - ROW, 1);
  addRow(doc, model);
  expect(heightOf(doc, "Note")).toBeCloseTo(before - 2 * ROW, 1);
});

test("a box with its text, a hairline and a picture go down with it, and come back", async () => {
  const doc = await open(
    pagePdf(
      [
        box(LEFT, 590, 200, 22),
        text(LEFT + 8, 597, "In the box"),
        `${LEFT} 578 150 0.5 re f`,
        `q 40 0 0 30 ${LEFT} 540 cm /Im1 Do Q`,
        text(LEFT, 300, "Far below"),
      ],
      "/XObject << /Im1 6 0 R >>",
      streamBody(
        "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8",
        "x",
      ),
    ),
  );
  const page = doc.page(0);
  const below = [
    runWith(doc, "In the box"),
    ...page.shapes.filter((shape) => shape.bounds.y < TABLE_BOTTOM - 5),
    ...page.images,
  ];
  expect(below).toHaveLength(4);
  const before = heights(doc);

  const history = addRow(doc, insertTable(doc));

  const expected = new Map(below.map(({ id }) => [id, ROW]));
  expect(drops(before, doc)).toEqual(expected);
  const reopened = (await saved(doc)).page(0);
  expect(reopened.images[0].bounds.y).toBeCloseTo(540 - ROW, 1);
  for (const y of [590, 578])
    expect(
      reopened.shapes.some((s) => Math.abs(s.bounds.y - (y - ROW)) < 0.1),
    ).toBe(true);

  history.undo(doc);
  expect(drops(before, doc)).toEqual(new Map());
  history.redo(doc);
  expect(drops(before, doc)).toEqual(expected);
});

test("a box drawn against the table's bottom line moves, whether or not the last row is shaded", async () => {
  for (const gap of [0, 1, 2])
    for (const shading of [[], [box(LEFT, TABLE_BOTTOM, 3 * COL_WIDTH, ROW)]]) {
      const y = TABLE_BOTTOM - gap - 18;
      const doc = await open(
        pagePdf([...shading, drawnTable(LEFT, TOP), box(LEFT, y, 200, 18)]),
      );
      const model = editDrawnTable(doc);
      const under = doc
        .page(0)
        .shapes.find((shape) => Math.abs(shape.bounds.width - 200) < 1)!;
      const before = heights(doc);

      addRow(doc, model);

      expect(drops(before, doc)).toEqual(new Map([[under.id, ROW]]));
    }
});

test("the table's own shading and lines stay when a row is added after another was deleted", async () => {
  const words = ["Item Colour", "Nut Red", "Bolt Blue", "Pin Green"];
  // The first table is recognised whole. The second loses its last column, so some of its lines stay among the page's shapes.
  for (const cells of [words.map((row) => row.split(" ")), CELLS]) {
    const doc = await open(
      pagePdf([
        box(LEFT, TABLE_BOTTOM, cells[0].length * 70, ROW),
        drawnTable(LEFT, TOP, 70, ROW, cells),
        text(LEFT, 604, "Note"),
      ]),
    );
    const model = editDrawnTable(doc);
    expect(model.rowFills).toHaveLength(1);
    new ModifyTableCommand({
      tableId: model.id,
      op: "delete-row",
      index: 1,
    }).apply(doc);
    expect(doc.page(0).shapes.length > 1).toBe(cells === CELLS);
    const before = heights(doc);

    // The first row added takes the space of the deleted one; the second needs room.
    addRow(doc, model);
    expect(drops(before, doc)).toEqual(new Map());
    addRow(doc, model);
    expect(drops(before, doc)).toEqual(
      new Map([[runWith(doc, "Note").id, ROW]]),
    );
  }
});

test("a line drawn just under the table moves with what is below", async () => {
  const doc = await open(
    pagePdf([`72 ${TABLE_BOTTOM - 1.5} 300 0.5 re f`, text(LEFT, 600, "Note")]),
  );
  const before = heights(doc);
  const { runs, shapes } = doc.page(0);

  addRow(doc, insertTable(doc));

  expect(drops(before, doc)).toEqual(
    new Map([...runs, ...shapes].map(({ id }) => [id, ROW])),
  );
});

test("a wider table below moves whole, lines and text together", async () => {
  const doc = await open(pagePdf([drawnTable(30, 606, 180, 60)]));
  const page = doc.page(0);
  const before = heights(doc);
  const other = [...page.runs, ...page.shapes];

  addRow(doc, insertTable(doc));

  expect(drops(before, doc)).toEqual(new Map(other.map(({ id }) => [id, ROW])));
});

test("a line beyond the table's edge moves with the wide text that would come down on it", async () => {
  const doc = await open(
    pagePdf([
      text(
        LEFT,
        600,
        "A note under the table, running on well past its edge ".repeat(2),
      ),
      "430 590 60 0.5 re f",
    ]),
  );
  const before = heights(doc);
  const { runs, shapes } = doc.page(0);

  addRow(doc, insertTable(doc));

  expect(drops(before, doc)).toEqual(
    new Map([...runs, ...shapes].map(({ id }) => [id, ROW])),
  );
});

test("a column beside the table, what is above it and a frame round the page stay", async () => {
  const doc = await open(
    pagePdf([
      text(LEFT, 720, "Heading"),
      ...[694, 672, 650, 628, 606, 584].map((y) => text(420, y, `Beside ${y}`)),
      text(LEFT, 600, "Note under the table"),
      "40 40 532 0.5 re f",
      "40 750 532 0.5 re f",
      "40 40 0.5 710 re f",
      "572 40 0.5 710 re f",
    ]),
  );
  const before = heights(doc);

  addRow(doc, insertTable(doc));

  expect(drops(before, doc)).toEqual(new Map([[runWith(doc, "Note").id, ROW]]));
});

test("a frame round the page stays whole when its sides are drawn in two parts that meet beside the table's bottom", async () => {
  const doc = await open(
    pagePdf([
      drawnTable(LEFT, TOP),
      text(LEFT, 600, "Note under the table"),
      "40 40 532 0.5 re f",
      "40 750 532 0.5 re f",
      ...[40, 572].flatMap((x) => [
        `${x} ${TABLE_BOTTOM} 0.5 ${750 - TABLE_BOTTOM} re f`,
        `${x} 40 0.5 ${TABLE_BOTTOM - 40} re f`,
      ]),
    ]),
  );
  const model = editDrawnTable(doc);
  const before = heights(doc);

  addRow(doc, model);

  expect(drops(before, doc)).toEqual(new Map([[runWith(doc, "Note").id, ROW]]));
});

test("nothing moves when the added row fits in the space under the table", async () => {
  const doc = await open(pagePdf([text(LEFT, 560, "Well below")]));
  const before = heights(doc);

  addRow(doc, insertTable(doc));

  expect(drops(before, doc)).toEqual(new Map());
});

test("the row is added but nothing moves when the page has no room left", async () => {
  const lines = Array.from({ length: 50 }, (_, i) =>
    text(LEFT, 600 - i * 12, `Line ${i}`),
  );
  const doc = await open(pagePdf(lines));
  const before = heights(doc);
  const model = insertTable(doc);

  addRow(doc, model);

  expect(model.rows).toBe(ROWS + 1);
  expect(drops(before, doc)).toEqual(new Map());
});

test("the row is added but nothing moves when another table being edited is in the way", async () => {
  const doc = await open(pagePdf([text(LEFT, 604, "Caption")]));
  const model = insertTable(doc);
  insertTable(doc, 30, 595);
  const before = heights(doc);

  addRow(doc, model);

  expect(model.rows).toBe(ROWS + 1);
  expect(drops(before, doc)).toEqual(new Map());
});

test("the row is added but nothing moves when the text below cannot leave its form", async () => {
  const doc = await open(
    pagePdf(
      ["/OC /Layer BDC /Fm1 Do EMC"],
      "/XObject << /Fm1 6 0 R >> /Properties << /Layer << /Type /OCG /Name (Layer) >> >>",
      streamBody(
        "/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >>",
        text(LEFT, 600, "Note in a layer"),
      ),
    ),
  );
  const before = heights(doc);
  const model = insertTable(doc);

  addRow(doc, model);

  expect(model.rows).toBe(ROWS + 1);
  expect(drops(before, doc)).toEqual(new Map());
});
