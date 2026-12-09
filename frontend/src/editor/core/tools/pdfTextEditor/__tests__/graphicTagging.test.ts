// @vitest-environment node
// jsdom's Blob cannot stream, so a saved file's object stream would not inflate.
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
import { TagGraphicCommand } from "@editor/tools/pdfTextEditor/commands/TagGraphicCommand";
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import { SetAltTextCommand } from "@editor/tools/pdfTextEditor/commands/SetAltTextCommand";
import { SetDecorativeCommand } from "@editor/tools/pdfTextEditor/commands/SetDecorativeCommand";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { Page } from "@editor/tools/pdfTextEditor/model/Page";
import type { ShapeObject } from "@editor/tools/pdfTextEditor/model/ShapeObject";
import { readTagMarks } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTagMarks";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { readFileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import {
  HistoryStack,
  HistoryStepError,
} from "@editor/tools/pdfTextEditor/store/HistoryStack";
import {
  graphicHolding,
  nextTodo,
  previousTodo,
  reviewItems,
} from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  graphicAccessibility,
  retaggableGraphic,
} from "@editor/tools/pdfTextEditor/util/graphicAccessibility";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const CHART_CONTENT =
  "/Figure <</MCID 0>> BDC 10 160 20 20 re f EMC\n" +
  "0 0 1 rg 40 20 20 60 re f\n" +
  "1 0 0 rg 70 20 20 90 re f\n" +
  "/Artifact BMC 0 g 10 10 180 2 re f EMC\n" +
  "/Span <</MCID 9>> BDC 120 20 10 10 re f 140 20 10 10 re f EMC\n";

/**
 * By default, shapes in content order: the file's described figure (MCID 0),
 * two untagged bars, an artifact rule, and two paths drawn in one sequence
 * marked with an MCID no element owns.
 */
function chartPdf(content = CHART_CONTENT): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 5 0 R /MarkInfo << /Marked true >> >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /StructParents 0 /Resources << /Font << /F1 9 0 R >> /XObject << /Fm 10 0 R >> >> >>",
      },
      { num: 4, body: streamBody("", content) },
      {
        num: 5,
        body: "<< /Type /StructTreeRoot /K 6 0 R /ParentTree 8 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 6,
        body: "<< /Type /StructElem /S /Document /P 5 0 R /K [7 0 R] >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Figure /P 6 0 R /Pg 3 0 R /K 0 /Alt (Logo) >>",
      },
      { num: 8, body: "<< /Nums [0 [7 0 R]] >>" },
      {
        num: 9,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 10,
        body: streamBody(
          "/Type /XObject /Subtype /Form /BBox [0 0 200 200]",
          "40 20 20 60 re f 70 20 20 90 re f",
        ),
      },
    ],
    1,
  );
}

const opened: EditorDocument[] = [];

async function open(bytes: Uint8Array): Promise<EditorDocument> {
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  return doc;
}

async function savedBytes(doc: EditorDocument): Promise<Uint8Array> {
  const blob = await exportToBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

function readShapes(doc: EditorDocument): Page {
  const page = doc.page(0);
  PdfiumTextReader.populate(doc, page);
  return page;
}

/** The page's shapes by role, in content order. */
function chartShapes(page: Page) {
  const [logo, blue, red, rule, left, right] = page.shapes;
  return { logo, blue, red, rule, left, right };
}

const accessibilityOf = (doc: EditorDocument, shapes: ShapeObject[]) =>
  graphicAccessibility(
    doc,
    shapes.map((s) => s.snapshot()),
  );

const tag = (
  shapes: ShapeObject[],
  as: "Figure" | "Formula" | "artifact",
  alt?: string,
) =>
  new TagGraphicCommand({
    pageIndex: 0,
    shapeIds: shapes.map((s) => s.id),
    as,
    alt,
  });

const marks = (doc: EditorDocument, shape: ShapeObject) =>
  readTagMarks(doc.module, shape.pdfiumObjPtr);

function pageSnapshot(page: Page): PageSnapshot {
  return {
    pageIndex: page.index,
    width: page.width,
    height: page.height,
    dirty: page.dirty,
    revision: page.revision,
    runs: page.runs.map((r) => r.snapshot()),
    images: page.images.map((i) => i.snapshot()),
    shapes: page.shapes.map((s) => s.snapshot()),
    display: page.display.toData(),
  };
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

describe("reading shapes' tags", () => {
  test("gives each shape its MCID or its artifact marking", async () => {
    const doc = await open(chartPdf());
    const { logo, blue, rule, left } = chartShapes(readShapes(doc));
    expect(logo.snapshot()).toMatchObject({ mcid: 0 });
    expect(blue.snapshot().mcid).toBeUndefined();
    expect(rule.snapshot()).toMatchObject({ artifact: true });
    expect(left.snapshot()).toMatchObject({ mcid: 9 });
  });
});

describe("graphicAccessibility", () => {
  test("offers untagged shapes a description as one new figure", async () => {
    const doc = await open(chartPdf());
    const { blue, red } = chartShapes(readShapes(doc));
    expect(accessibilityOf(doc, [blue, red])).toEqual({
      kind: "describable",
      description: null,
      type: null,
      canBeDecorative: true,
    });
  });

  test("describes the file's figure through its element", async () => {
    const doc = await open(chartPdf());
    const { logo } = chartShapes(readShapes(doc));
    expect(accessibilityOf(doc, [logo])).toMatchObject({
      kind: "describable",
      description: "Logo",
      type: "Figure",
    });
  });

  test("refuses one description across the file's figure and other shapes", async () => {
    const doc = await open(chartPdf());
    const { logo, blue } = chartShapes(readShapes(doc));
    expect(accessibilityOf(doc, [logo, blue])).toMatchObject({
      kind: "blocked",
      blocker: "mixed",
    });
  });

  test("refuses part of a marked-content sequence, but takes all of it", async () => {
    const doc = await open(chartPdf());
    const { left, right } = chartShapes(readShapes(doc));
    expect(accessibilityOf(doc, [left])).toMatchObject({ kind: "blocked" });
    expect(accessibilityOf(doc, [left, right])).toMatchObject({
      kind: "describable",
      type: null,
    });
  });
});

describe("TagGraphicCommand", () => {
  test("tags several shapes as one described figure, undoably", async () => {
    const doc = await open(chartPdf());
    const { blue, red } = chartShapes(readShapes(doc));
    const history = new HistoryStack();
    history.execute(tag([blue, red], "Figure", "Sales by quarter"), doc);
    expect(marks(doc, blue)).toEqual([{ name: "Figure", mcid: 10 }]);
    expect(marks(doc, red)).toEqual([{ name: "Figure", mcid: 10 }]);
    expect(accessibilityOf(doc, [blue, red])).toMatchObject({
      kind: "describable",
      description: "Sales by quarter",
      type: "Figure",
    });

    history.undo(doc);
    expect(marks(doc, blue)).toEqual([]);
    expect(blue.mcid).toBeNull();
    expect(doc.structure(0).addedElements()).toEqual([]);

    history.redo(doc);
    expect(red.mcid).toBe(10);
    expect(doc.structure(0).alt(10)).toBe("Sales by quarter");
  });

  test("saves the shapes as one figure that reopens described", async () => {
    const doc = await open(chartPdf());
    const { blue, red, rule } = chartShapes(readShapes(doc));
    new HistoryStack().execute(
      tag([blue, red, rule], "Figure", "Sales by quarter"),
      doc,
    );

    const bytes = await savedBytes(doc);
    const saved = await readFileStructure(bytes);
    expect(saved!.pages.get(0)!.elements).toMatchObject([
      { type: "Figure", alt: "Logo" },
      { type: "Figure", alt: "Sales by quarter" },
    ]);

    const reopened = await open(bytes);
    const shapes = chartShapes(readShapes(reopened));
    expect(
      accessibilityOf(reopened, [shapes.blue, shapes.red, shapes.rule]),
    ).toMatchObject({
      kind: "describable",
      description: "Sales by quarter",
      type: "Figure",
    });
  });

  test("marks shapes decorative together, and back", async () => {
    const doc = await open(chartPdf());
    const { blue, rule } = chartShapes(readShapes(doc));
    const history = new HistoryStack();
    history.execute(tag([blue, rule], "artifact"), doc);
    expect(marks(doc, blue)).toEqual([{ name: "Artifact", mcid: null }]);
    expect(accessibilityOf(doc, [blue, rule])).toEqual({
      kind: "decorative",
      canUndecorate: true,
    });

    history.execute(tag([blue, rule], "Figure"), doc);
    expect(accessibilityOf(doc, [blue, rule])).toMatchObject({
      kind: "describable",
      description: null,
      type: "Figure",
    });

    history.undo(doc);
    history.undo(doc);
    expect(marks(doc, rule)).toEqual([{ name: "Artifact", mcid: null }]);
    expect(marks(doc, blue)).toEqual([]);
  });

  test("regroups an added figure's shapes into a new one, putting it back on undo", async () => {
    const doc = await open(chartPdf());
    const { blue, red, rule } = chartShapes(readShapes(doc));
    const history = new HistoryStack();
    history.execute(tag([blue, red], "Figure", "Bars"), doc);
    history.execute(tag([blue, red, rule], "Figure", "Bars and axis"), doc);
    expect(doc.structure(0).addedElements()).toEqual([
      { mcid: 11, type: "Figure", alt: "Bars and axis", lang: null },
    ]);

    history.undo(doc);
    expect(doc.structure(0).addedElements()).toEqual([
      { mcid: 10, type: "Figure", alt: "Bars", lang: null },
    ]);
    expect(marks(doc, red)).toEqual([{ name: "Figure", mcid: 10 }]);
  });

  test("keeps an added figure that shapes outside the selection still hold", async () => {
    const doc = await open(chartPdf());
    const { blue, red } = chartShapes(readShapes(doc));
    const history = new HistoryStack();
    history.execute(tag([blue, red], "Figure", "Bars"), doc);
    history.execute(tag([blue], "artifact"), doc);
    expect(doc.structure(0).addedElements()).toEqual([
      { mcid: 10, type: "Figure", alt: "Bars", lang: null },
    ]);
    expect(accessibilityOf(doc, [red])).toMatchObject({
      kind: "describable",
      description: "Bars",
    });
  });

  test("keeps an added figure that text still holds", async () => {
    const doc = await open(
      chartPdf(CHART_CONTENT + "BT /F1 8 Tf 10 190 Td (Sales) Tj ET\n"),
    );
    const page = readShapes(doc);
    const { blue } = chartShapes(page);
    const history = new HistoryStack();
    history.execute(tag([blue], "Figure", "Bars"), doc);
    // As an image replaced on a mark list of its own keeps the figure it shared with a path.
    const caption = page.runs.find((r) => r.text.includes("Sales"))!;
    caption.tagMarks = [{ name: "Figure", mcid: 10 }];
    history.execute(tag([blue], "artifact"), doc);
    expect(doc.structure(0).addedElements()).toEqual([
      { mcid: 10, type: "Figure", alt: "Bars", lang: null },
    ]);
  });

  test("refuses a shape under a mark it could not put back whole", async () => {
    const doc = await open(
      chartPdf(
        "/Span <</MCID 21>> BDC /Span <</ActualText (Bar)>> BDC " +
          "40 20 20 60 re f EMC EMC\n",
      ),
    );
    const [bar] = readShapes(doc).shapes;
    expect(retaggableGraphic(doc, [bar.snapshot()])).toBeNull();
    expect(() =>
      new HistoryStack().execute(tag([bar], "artifact"), doc),
    ).toThrow(HistoryStepError);
    expect(readTagMarks(doc.module, bar.pdfiumObjPtr)).toEqual([
      { name: "Span", mcid: 21 },
    ]);
  });

  test("refuses content the file's elements own", async () => {
    const doc = await open(chartPdf());
    const { logo } = chartShapes(readShapes(doc));
    expect(() =>
      new HistoryStack().execute(tag([logo], "artifact"), doc),
    ).toThrow(HistoryStepError);
    expect(marks(doc, logo)).toEqual([{ name: "Figure", mcid: 0 }]);
  });

  test("undoes the typing that follows in the same step", async () => {
    const doc = await open(chartPdf());
    const { blue, red } = chartShapes(readShapes(doc));
    const history = new HistoryStack();
    history.execute(tag([blue, red], "Figure", "S"), doc);
    history.execute(
      new SetAltTextCommand({ pageIndex: 0, mcid: 10, alt: "Sales" }),
      doc,
    );
    history.undo(doc);
    expect(blue.mcid).toBeNull();
    expect(doc.structure(0).addedElements()).toEqual([]);
  });
});

describe("reviewing graphics", () => {
  test("lists a figure drawn with shapes once, to do until described", async () => {
    const doc = await open(chartPdf());
    const page = readShapes(doc);
    const { logo, blue, red } = chartShapes(page);
    const history = new HistoryStack();
    history.execute(tag([blue, red], "Figure"), doc);

    const graphics = () =>
      reviewItems(doc, [pageSnapshot(page)]).filter(
        (i) => i.graphicTag === "figure",
      );
    expect(graphics()).toMatchObject([
      { id: logo.id, status: "done", shapeIds: [logo.id] },
      { id: blue.id, status: "todo", shapeIds: [blue.id, red.id] },
    ]);

    history.execute(
      new SetAltTextCommand({ pageIndex: 0, mcid: 10, alt: "Sales" }),
      doc,
    );
    expect(graphics()[1]).toMatchObject({ status: "done" });
  });

  test("lists untagged shapes that touch or share a sequence as one item to do, and decorative ones as done", async () => {
    const doc = await open(chartPdf());
    const page = readShapes(doc);
    const { blue, red, rule, left, right } = chartShapes(page);

    const items = reviewItems(doc, [pageSnapshot(page)]).filter(
      (i) => i.graphicTag !== "figure",
    );
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          graphicTag: "untagged",
          status: "todo",
          shapeIds: [blue.id],
        }),
        expect.objectContaining({
          graphicTag: "untagged",
          status: "todo",
          shapeIds: [red.id],
        }),
        expect.objectContaining({
          graphicTag: "untagged",
          status: "todo",
          shapeIds: [left.id, right.id],
        }),
        expect.objectContaining({
          graphicTag: "decorative",
          status: "done",
          shapeIds: [rule.id],
        }),
      ]),
    );
    expect(items).toHaveLength(4);
  });
});

describe("stepping from part of a graphic", () => {
  test("steps on from the graphic one of its shapes belongs to", async () => {
    const doc = await open(chartPdf());
    const page = readShapes(doc);
    const { left, right } = chartShapes(page);
    const items = reviewItems(doc, [pageSnapshot(page)]);
    const todos = items.filter((i) => i.status === "todo");
    const at = todos.findIndex((i) => i.id === left.id);
    expect(at).toBeGreaterThan(0);

    const anchor = graphicHolding(items, [right.id]);
    expect(anchor?.id).toBe(left.id);
    expect(nextTodo(items, anchor!.id)).toBe(todos[(at + 1) % todos.length]);
    expect(previousTodo(items, anchor!.id)).toBe(todos[at - 1]);
  });
});

describe("reviewing the file's figures and shared sequences", () => {
  test("keeps a file figure marked decorative listed as done", async () => {
    const doc = await open(chartPdf());
    const page = readShapes(doc);
    const { logo } = chartShapes(page);
    const logoItem = () =>
      reviewItems(doc, [pageSnapshot(page)]).find((i) => i.id === logo.id);
    const history = new HistoryStack();
    history.execute(
      new SetDecorativeCommand({ pageIndex: 0, mcid: 0, decorative: true }),
      doc,
    );
    expect(logoItem()).toMatchObject({
      graphicTag: "decorative",
      status: "done",
    });

    history.undo(doc);
    expect(logoItem()).toMatchObject({ graphicTag: "figure", status: "done" });
  });

  test("lists a figure a form draws, though its shapes cannot move", async () => {
    const doc = await open(chartPdf("/Figure <</MCID 0>> BDC /Fm Do EMC\n"));
    const page = readShapes(doc);
    const [first, second] = page.shapes;
    expect(first.snapshot().movable).toBe(false);
    expect(
      reviewItems(doc, [pageSnapshot(page)]).filter(
        (i) => i.kind === "graphic",
      ),
    ).toMatchObject([
      { graphicTag: "figure", status: "done", shapeIds: [first.id, second.id] },
    ]);
  });

  test("keeps a shape that touches one drawn with a page background", async () => {
    const doc = await open(
      chartPdf(
        "/Span <</MCID 20>> BDC 0 0 200 200 re f 160 100 10 10 re f EMC\n" +
          "171 100 10 10 re f\n",
      ),
    );
    const page = readShapes(doc);
    const [, loose] = page.shapes;
    const untagged = reviewItems(doc, [pageSnapshot(page)]).filter(
      (i) => i.graphicTag === "untagged",
    );
    expect(untagged).toMatchObject([{ shapeIds: [loose.id] }]);
  });
});

describe("auto-tagging a page", () => {
  test("shows the shapes it marks decorative as done, and as untagged again on undo", async () => {
    const doc = await open(chartPdf());
    const page = readShapes(doc);
    const { logo, blue, red, left, right } = chartShapes(page);

    const history = new HistoryStack();
    history.execute(new TagPageContentCommand({ pageIndex: 0 }), doc);
    for (const shape of [blue, red, left, right]) {
      expect(shape.artifact).toBe(true);
      expect(marks(doc, shape).map((m) => m.name)).toEqual(["Artifact"]);
    }
    expect(logo).toMatchObject({ artifact: false, mcid: 0 });
    expect(
      reviewItems(doc, [pageSnapshot(page)]).filter((i) => i.status === "todo"),
    ).toEqual([]);

    history.undo(doc);
    expect(blue.artifact).toBe(false);
    expect(left).toMatchObject({ artifact: false, mcid: 9 });
    expect(
      reviewItems(doc, [pageSnapshot(page)]).filter(
        (i) => i.graphicTag === "untagged",
      ),
    ).toHaveLength(3);
  });
});
