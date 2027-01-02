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

const text = (x: number, y: number, words: string, size = 10) =>
  `BT /F1 ${size} Tf ${x} ${y} Td (${words}) Tj ET`;
const line = (x: number, y: number, w: number, h = 0.5) =>
  `${x} ${y} ${w} ${h} re f`;
const box = (x: number, y: number, w: number, h: number) =>
  `0.8 0.9 1 rg ${line(x, y, w, h)} 0 g`;

const CELLS = [
  ["Item", "Qty", "Price"],
  ["Widget 1", "10.10", "13.20"],
  ["Widget 2", "17.10", "20.20"],
  ["Widget 3", "24.10", "27.20"],
];

function drawnTable(
  x = LEFT,
  top = TOP,
  colWidth = COL_WIDTH,
  rowHeight = ROW,
  cells = CELLS,
): string {
  const width = cells[0].length * colWidth;
  const height = cells.length * rowHeight;
  const middle = (r: number) => top - (r + 0.5) * rowHeight - ROW / 5;
  return [
    ...[0, 1, 2, 3, 4].map((r) => line(x, top - r * rowHeight, width)),
    ...[...cells[0], ""].map((_, c) =>
      line(x + c * colWidth, top - height, 0.5, height),
    ),
    ...cells.flatMap((row, r) =>
      row.map((words, c) => text(x + c * colWidth + 5, middle(r), words)),
    ),
  ].join("\n");
}

/** A page drawing `content`, with `objects` numbered from 6. */
function pagePdf(
  content: string[],
  objects: string[] = [],
  resources = "",
  annotations = "",
): Uint8Array {
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [${annotations}] ` +
      `/Resources << /Font << /F1 5 0 R >> ${resources} >> >>`,
    streamBody("", `${content.join("\n")}\n`),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...objects,
  ];
  return buildClassicPdf(
    bodies.map((body, i) => ({ num: i + 1, body })),
    1,
  );
}

const opened: EditorDocument[] = [];

beforeAll(async () => {
  const wasm = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  const headers = { "Content-Type": "application/wasm" };
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).endsWith(".wasm")
      ? new Response(wasm, { headers })
      : new Response(null, { status: 404 }),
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

const savedBytes = async (doc: EditorDocument) =>
  new Uint8Array(await (await exportToBlob(doc)).arrayBuffer());

function editDrawnTable(doc: EditorDocument): TableModel {
  const page = doc.page(0);
  const runs = page.runs.map((run) => run.snapshot());
  const [table] = detectTables(runs, 0, {}, page.rules);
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

/** Tells how far down each thing now on the page has moved since, by its words or its old corner, leaving out what stayed. */
function watch(doc: EditorDocument) {
  const { runs, shapes, images } = doc.page(0);
  const before = [...runs, ...shapes, ...images].map((item) => {
    const { x, y } = item.bounds;
    const corner = `${Math.round(x)},${Math.round(y)}`;
    return { item, y, name: "text" in item ? item.text.trim() : corner };
  });
  const drops = () =>
    before.map(({ item, name, y }): [string, number] => [
      name,
      Math.round((y - item.bounds.y) * 100) / 100,
    ]);
  return {
    moved: () => Object.fromEntries(drops().filter(([, drop]) => drop !== 0)),
    everything: drops().map(([name]) => name),
  };
}

const byRow = (names: string[]) =>
  Object.fromEntries(names.map((name) => [name, ROW]));

const WIDE = "A note under the table, running on past its edge ".repeat(2);
const note = text(LEFT, 600, "Note");
const frame = (bottom: number, ...joints: number[]) => [
  ...[bottom, 750].map((y) => line(40, y, 532)),
  ...[bottom, ...joints].flatMap((y, i) =>
    [40, 572].map((x) => line(x, y, 0.5, (joints[i] ?? 750) - y)),
  ),
];

// What is on the page, and what of it an added row moves: all of it, or what is named.
test.each<[string, string[], "all" | string[]]>([
  ["a line just under the table", [line(LEFT, 618.5, 300), note], "all"],
  ["a wider table below, whole", [drawnTable(30, 606, 180, 60)], "all"],
  [
    "a line past the table's edge that wide text would come down on",
    [text(LEFT, 600, WIDE), line(430, 590, 60)],
    "all",
  ],
  [
    "the whole of a line drawn in pieces that runs past the table's edge",
    [text(80, 605, "Left"), text(160, 605, "Middle"), text(450, 605, "Right")],
    "all",
  ],
  [
    "neither a column beside the table nor what is above it",
    [
      text(LEFT, 720, "Heading"),
      ...[690, 672, 654, 636, 618, 600, 582].map((y) =>
        text(420, y, `At ${y}`),
      ),
      note,
    ],
    ["Note"],
  ],
  [
    "no heading above it, however far down its line box reaches",
    [text(LEFT, 705, "Hi", 190), line(LEFT, 615, 300, 1)],
    ["72,615"],
  ],
  [
    "a rule in the way, but not the line beside the table it is joined to",
    [line(60, 560, 1, 140), line(60, 585, 420, 1), note],
    ["Note", "60,585"],
  ],
  ["no frame round the page", [...frame(40), note], ["Note"]],
  // Its sides meet beside the table's bottom.
  ["no frame drawn in halves", [...frame(40, TABLE_BOTTOM), note], ["Note"]],
  ["nothing out of the frame it is in", [...frame(592), note], []],
  ["nothing when the row fits", [text(LEFT, 560, "Well below")], []],
  [
    "nothing when the page has no room left",
    Array.from({ length: 50 }, (_, i) => text(LEFT, 600 - i * 12, `Row ${i}`)),
    [],
  ],
])("adding a row moves %s", async (_, content, expected) => {
  const doc = await open(pagePdf(content));
  const { moved, everything } = watch(doc);
  const model = insertTable(doc);

  addRow(doc, model, 1);

  expect(model.rows).toBe(ROWS + 1);
  expect(moved()).toEqual(byRow(expected === "all" ? everything : expected));
});

test("a box with its text, a hairline and a picture go down with it, and come back", async () => {
  const image = streamBody(
    "/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8",
    "x",
  );
  const content = [
    drawnTable(),
    box(LEFT, 590, 200, 22),
    text(LEFT + 8, 597, "In the box"),
    line(LEFT, 578, 150),
    `q 40 0 0 30 ${LEFT} 540 cm /Im1 Do Q`,
    text(LEFT, 300, "Far below"),
  ];
  const doc = await open(
    pagePdf(content, [image], "/XObject << /Im1 6 0 R >>"),
  );
  const { moved } = watch(doc);
  const expected = byRow(["In the box", "72,590", "72,578", "72,540"]);
  const model = editDrawnTable(doc);

  const history = addRow(doc, model);

  expect(moved()).toEqual(expected);
  const places = (of: EditorDocument) => {
    const { runs, shapes, images } = of.page(0);
    return [...runs, ...shapes.filter((s) => s.bounds.y < 600), ...images]
      .map(({ bounds }) => `${bounds.x.toFixed(1)} ${bounds.y.toFixed(1)}`)
      .sort();
  };
  expect(places(await open(await savedBytes(doc)))).toEqual(places(doc));

  history.undo(doc);
  expect(moved()).toEqual({});
  expect(places(await open(await savedBytes(doc)))).toEqual(places(doc));
  history.redo(doc);
  expect(moved()).toEqual(expected);
});

test("links and highlights go with the text they are on, and come back", async () => {
  const mark = (subtype: string, rect: string, rest = "") =>
    `<< /Type /Annot /Subtype /${subtype} /Rect [${rect}] ${rest} >>`;
  const marks = [
    mark(
      "Highlight",
      "70.3 596 170 611",
      "/QuadPoints [70.3 611 170 611 70.3 596 170 596]",
    ),
    mark("Link", "76 622 130 637"),
    mark("Link", "76 642 130 657"),
  ];
  const content = [drawnTable(), text(LEFT, 600, "Note under the table")];
  const doc = await open(pagePdf(content, marks, "", "6 0 R 7 0 R 8 0 R"));
  const places = async () => {
    const file = Buffer.from(await savedBytes(doc)).toString("latin1");
    return [...file.matchAll(/\/(Rect|QuadPoints) ?([[\]\d. ]+)/g)]
      .map(([, key, at]) =>
        [key, ...at.match(/[\d.]+/g)!.map((n) => Number(n).toFixed(1))].join(
          " ",
        ),
      )
      .sort();
  };
  const before = await places();

  // Above the last row, whose "Widget 3" the first link is on; the other is on "Widget 2".
  const history = addRow(doc, editDrawnTable(doc), 3);

  const after = [
    "QuadPoints 70.3 591.0 170.0 591.0 70.3 576.0 170.0 576.0",
    "Rect 70.3 576.0 170.0 591.0",
    "Rect 76.0 602.0 130.0 617.0",
    "Rect 76.0 642.0 130.0 657.0",
  ];
  expect(await places()).toEqual(after);
  expect(doc.page(0).annotations[0].rect.y).toBe(576);
  history.undo(doc);
  expect(await places()).toEqual(before);
  history.redo(doc);
  expect(await places()).toEqual(after);
});

test("a box drawn against the table's bottom line moves, whether or not the last row is shaded", async () => {
  for (const gap of [0, 1, 2])
    for (const shading of [[], [box(LEFT, TABLE_BOTTOM, 3 * COL_WIDTH, ROW)]]) {
      const under = box(LEFT + 1, TABLE_BOTTOM - gap - 18, 200, 18);
      const doc = await open(pagePdf([...shading, drawnTable(), under]));
      const model = editDrawnTable(doc);
      const { moved } = watch(doc);

      addRow(doc, model);

      expect(moved()).toEqual({ [`73,${TABLE_BOTTOM - gap - 18}`]: ROW });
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
    const { moved } = watch(doc);

    // The first row added takes the space of the deleted one; the second needs room.
    addRow(doc, model);
    expect(moved()).toEqual({});
    addRow(doc, model);
    expect(moved()).toEqual({ Note: ROW });
  }
});

test("the row is added but nothing moves when what is in the way cannot", async () => {
  const layer = streamBody(
    "/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >>",
    text(LEFT, 600, "Note in a layer"),
  );
  const inLayer = pagePdf(
    ["/OC /Layer BDC /Fm1 Do EMC"],
    [layer],
    "/XObject << /Fm1 6 0 R >> /Properties << /Layer << /Type /OCG /Name (Layer) >> >>",
  );
  for (const pdf of [inLayer, pagePdf([text(LEFT, 604, "Caption")])]) {
    const doc = await open(pdf);
    const model = insertTable(doc);
    // Another table being edited.
    if (pdf !== inLayer) insertTable(doc, 30, 595);
    const { moved } = watch(doc);

    addRow(doc, model);

    expect(model.rows).toBe(ROWS + 1);
    expect(moved()).toEqual({});
  }
});
