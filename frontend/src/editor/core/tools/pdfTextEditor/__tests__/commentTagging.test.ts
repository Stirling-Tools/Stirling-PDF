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
import { SetCommentContentsCommand } from "@editor/tools/pdfTextEditor/commands/SetCommentContentsCommand";
import {
  TagCommentCommand,
  taggableComments,
} from "@editor/tools/pdfTextEditor/commands/TagCommentCommand";
import { TagPageContentCommand } from "@editor/tools/pdfTextEditor/commands/TagPageContentCommand";
import { ensurePageRead } from "@editor/tools/pdfTextEditor/hooks/useDocumentLoader";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { elementKids } from "@editor/tools/pdfTextEditor/pdfdoc/markedContent";
import {
  RawPdf,
  referencedObject,
} from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { readFileStructure } from "@editor/tools/pdfTextEditor/pdfdoc/readFileStructure";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";
import { PdfiumTextReader } from "@editor/tools/pdfTextEditor/pdfium/PdfiumTextReader";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import { HistoryStack } from "@editor/tools/pdfTextEditor/store/HistoryStack";
import { reviewItems } from "@editor/tools/pdfTextEditor/util/accessibilityProgress";
import { annotationAccessibility } from "@editor/tools/pdfTextEditor/util/annotationAccessibility";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  buildClassicPdf,
  streamBody,
  type FixtureObject,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

const LINE = "BT /F1 12 Tf 72 700 Td (Read this note) Tj ET\n";
const NOTE = 20;
const STAMP = 21;
const POPUP = 22;
const LINK = 23;
const HIDDEN = 24;
const FIELD = 25;

/** A sticky note beside the line, a stamp and a field below it, and annotations that are no comments. */
const ANNOTATIONS: FixtureObject[] = [
  {
    num: NOTE,
    body: `<< /Type /Annot /Subtype /Text /Rect [300 690 320 710] /Contents (Check the totals) /Popup ${POPUP} 0 R >>`,
  },
  {
    num: STAMP,
    body: "<< /Type /Annot /Subtype /Stamp /Rect [72 500 200 540] >>",
  },
  {
    num: POPUP,
    body: `<< /Type /Annot /Subtype /Popup /Rect [320 600 500 700] /Parent ${NOTE} 0 R >>`,
  },
  {
    num: LINK,
    body: "<< /Type /Annot /Subtype /Link /Rect [72 697 160 712] /A << /S /URI /URI (https://example.com) >> >>",
  },
  {
    num: HIDDEN,
    body: "<< /Type /Annot /Subtype /Square /F 2 /Rect [400 400 450 450] >>",
  },
  {
    num: FIELD,
    body: "<< /Type /Annot /Subtype /Widget /FT /Tx /T (total) /Rect [72 600 200 620] >>",
  },
];

function page(content: string, extra = ""): FixtureObject[] {
  const annots = ANNOTATIONS.map((a) => `${a.num} 0 R`).join(" ");
  return [
    { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
    {
      num: 3,
      body:
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ` +
        `/Annots [${annots}]${extra} /Resources << /Font << /F1 5 0 R >> >> >>`,
    },
    { num: 4, body: streamBody("", content) },
    { num: 5, body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" },
    ...ANNOTATIONS,
  ];
}

function untaggedPdf(): Uint8Array {
  return buildClassicPdf(
    [{ num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" }, ...page(LINE)],
    1,
  );
}

/**
 * The line tagged as paragraph 9 (MCID 0) in Document 8. With `held` an
 * Annot 10 holds the sticky note, and with `popupHeld` its described popup.
 */
function taggedPdf({ held = false, popupHeld = false } = {}): Uint8Array {
  const holds = held ? [NOTE, ...(popupHeld ? [POPUP] : [])] : [];
  const keyOf = (num: number) => holds.indexOf(num) + 1;
  const parentTree = holds.map((num) => ` ${keyOf(num)} 10 0 R`).join("");
  const objrs = holds.map((num) => `<< /Type /OBJR /Obj ${num} 0 R >>`);
  const objects = page(
    `/P <</MCID 0>> BDC ${LINE}EMC\n`,
    " /StructParents 0",
  ).map((o) => {
    if (!holds.includes(o.num)) return o;
    const described = o.num === POPUP ? " /Contents (Check the totals)" : "";
    const entries = ` /StructParent ${keyOf(o.num)}${described} >>`;
    return { ...o, body: o.body.replace(/ >>$/, entries) };
  });
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 7 0 R >>",
      },
      ...objects,
      {
        num: 7,
        body: `<< /Type /StructTreeRoot /K 8 0 R /ParentTree << /Nums [0 [9 0 R]${parentTree}] >> /ParentTreeNextKey ${holds.length + 1} >>`,
      },
      {
        num: 8,
        body: `<< /Type /StructElem /S /Document /P 7 0 R /K [9 0 R${held ? " 10 0 R" : ""}] >>`,
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 0 >>",
      },
      ...(held
        ? [
            {
              num: 10,
              body: `<< /Type /StructElem /S /Annot /P 8 0 R /Pg 3 0 R /K [${objrs.join(" ")}] >>`,
            },
          ]
        : []),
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

/** The document in a store with its first page read, as the review has it. */
async function openInStore(bytes: Uint8Array) {
  const store = new EditorStore();
  const doc = await EditorDocument.open(bytes);
  opened.push(doc);
  await store.setDocument(doc);
  const first = doc.page(0);
  store.publishPages([
    {
      pageIndex: 0,
      width: first.width,
      height: first.height,
      dirty: false,
      revision: 0,
      runs: [],
      images: [],
      shapes: [],
      display: first.display.toData(),
    },
  ]);
  ensurePageRead(store, 0);
  return { doc, pages: () => store.getState().pages };
}

async function savedBytes(doc: EditorDocument): Promise<Uint8Array> {
  const blob = await exportToBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

async function saved(doc: EditorDocument): Promise<RawPdf> {
  return (await RawPdf.parse(await savedBytes(doc)))!;
}

function autoTag(doc: EditorDocument, history = new HistoryStack()): void {
  history.execute(new TagPageContentCommand({ pageIndex: 0 }), doc);
}

function treeRoot(pdf: RawPdf): number {
  return pdf.dictRef(pdf.objectBody(pdf.rootNum)!, "StructTreeRoot")!;
}

function documentElement(pdf: RawPdf): number {
  return pdf.dictRef(pdf.objectBody(treeRoot(pdf))!, "K")!;
}

/** An element's kids: an element as its /S, an OBJR as `OBJR n` for the object it names, an MCID as its number. */
function kidsOf(pdf: RawPdf, num: number): string[] {
  return elementKids(pdf, pdf.objectBody(num)!)!.map((kid) => {
    const ref = referencedObject(kid);
    if (ref !== null) return `/${pdf.dictName(pdf.objectBody(ref)!, "S")}`;
    if (!kid.startsWith("<<")) return kid;
    return `${pdf.dictName(kid, "Type")} ${pdf.dictRef(kid, "Obj")}`;
  });
}

/** The element the annotation's /StructParent entry names; null when it has none. */
function holder(pdf: RawPdf, annotation: number): number | null {
  const key = pdf.dictInt(pdf.objectBody(annotation)!, "StructParent");
  if (key === null) return null;
  const entry = pdf.numberTreeEntry(treeRoot(pdf), "ParentTree", key);
  return entry ? referencedObject(entry.span.text) : null;
}

function contents(pdf: RawPdf, annotation: number): string | null {
  const span = pdf.valueSpan(pdf.objectBody(annotation)!, "Contents");
  return span && decodeTextString(span.text);
}

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
    ),
  );
});

afterEach(() => {
  while (opened.length) opened.pop()!.dispose();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("reading comments", () => {
  test("reads each shown annotation that takes an Annot, leaving out links, widgets, popups and hidden ones", async () => {
    const structure = await readFileStructure(untaggedPdf());
    expect(structure!.comments.get(0)).toEqual([
      {
        annotation: NOTE,
        position: 0,
        subtype: "Text",
        rect: { x: 300, y: 690, width: 20, height: 20 },
        contents: "Check the totals",
        holder: null,
        popup: { annotation: POPUP, contents: null, holder: null },
      },
      {
        annotation: STAMP,
        position: 1,
        subtype: "Stamp",
        rect: { x: 72, y: 500, width: 128, height: 40 },
        contents: null,
        holder: null,
        popup: null,
      },
    ]);
  });

  test("reads the Annot the file gives a comment", async () => {
    const structure = await readFileStructure(taggedPdf({ held: true }));
    expect(structure!.comments.get(0)![0].holder).toBe("10");
  });

  test("outlines the comments and the field PDFium draws, at their places in /Annots", async () => {
    const doc = await open(untaggedPdf());
    const boxes = doc.page(0).annotations;
    expect(boxes.map(({ kind, index }) => ({ kind, index }))).toEqual([
      { kind: "comment", index: 0 },
      { kind: "stamp", index: 1 },
      { kind: "widget", index: 5 },
    ]);
    const comments = doc.structure(0).comments.all();
    for (const box of boxes.slice(0, 2)) {
      const comment = annotationAccessibility(doc, 0, box);
      if (comment.kind !== "editable") throw new Error(`no comment ${box.id}`);
      expect(comment.holder).toBe("Annot");
      const read = comments.find((c) => c.annotation === comment.annotation);
      expect(read?.rect).toEqual(box.rect);
    }
  });
});

describe("tagging comments", () => {
  test("tags each comment as an Annot after the text before it, keeping its description and holding its popup", async () => {
    const doc = await open(untaggedPdf());
    autoTag(doc);

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual([
      "/P",
      "/Form",
      "/Annot",
      "/Annot",
    ]);
    const note = holder(pdf, NOTE)!;
    expect(kidsOf(pdf, note)).toEqual([`OBJR ${NOTE}`, `OBJR ${POPUP}`]);
    expect(holder(pdf, POPUP)).toBe(note);
    expect(kidsOf(pdf, holder(pdf, STAMP)!)).toEqual([`OBJR ${STAMP}`]);
    expect(contents(pdf, NOTE)).toBe("Check the totals");
    expect(contents(pdf, POPUP)).toBe("Check the totals");
    expect(holder(pdf, HIDDEN)).toBeNull();
  });

  test("tags a comment with a description in one step, and undoing it leaves nothing to save", async () => {
    const doc = await open(taggedPdf());
    const history = new HistoryStack();
    history.execute(
      new TagCommentCommand({
        pageIndex: 0,
        annotation: STAMP,
        contents: "Approved stamp",
      }),
      doc,
    );
    expect(
      annotationAccessibility(doc, 0, { kind: "stamp", index: 1 }),
    ).toEqual({
      kind: "editable",
      holder: "Annot",
      annotation: STAMP,
      tagged: true,
      description: "Approved stamp",
    });
    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual(["/P", "/Annot"]);
    expect(contents(pdf, STAMP)).toBe("Approved stamp");

    history.undo(doc);
    expect(doc.annotationEdits()).toEqual([]);
  });

  test("counts the structure tree tagging a comment alone makes the save create", async () => {
    const doc = await open(untaggedPdf());
    expect(doc.hasStructureTree()).toBe(false);
    new HistoryStack().execute(
      new TagCommentCommand({ pageIndex: 0, annotation: STAMP }),
      doc,
    );
    expect(doc.hasStructureTree()).toBe(true);
  });

  test("leaves a comment the file gives an element alone, its popup with it", async () => {
    const doc = await open(taggedPdf({ held: true, popupHeld: true }));
    expect(
      taggableComments(doc, 0).map((comment) => comment.annotation),
    ).toEqual([STAMP]);
    expect(
      annotationAccessibility(doc, 0, { kind: "comment", index: 0 }),
    ).toMatchObject({ tagged: true });
  });
});

describe("comment popups", () => {
  test("puts a popup in the Annot the file gives its comment, with the comment's description", async () => {
    const doc = await open(taggedPdf({ held: true }));
    expect(
      taggableComments(doc, 0).map((comment) => comment.annotation),
    ).toEqual([NOTE, STAMP]);
    new HistoryStack().execute(
      new TagCommentCommand({ pageIndex: 0, annotation: NOTE }),
      doc,
    );

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf))).toEqual(["/P", "/Annot"]);
    expect(kidsOf(pdf, 10)).toEqual([`OBJR ${NOTE}`, `OBJR ${POPUP}`]);
    expect(holder(pdf, POPUP)).toBe(10);
    expect(contents(pdf, POPUP)).toBe("Check the totals");
  });

  test("keeps a held popup's description in step with its comment's", async () => {
    const doc = await open(taggedPdf({ held: true, popupHeld: true }));
    new HistoryStack().execute(
      new SetCommentContentsCommand({
        pageIndex: 0,
        annotation: NOTE,
        contents: "Check the totals add up",
      }),
      doc,
    );
    expect(contents(await saved(doc), POPUP)).toBe("Check the totals add up");
  });

  test("removes a held popup's description with its comment's, leaving both tagged", async () => {
    const doc = await open(taggedPdf({ held: true, popupHeld: true }));
    new HistoryStack().execute(
      new SetCommentContentsCommand({
        pageIndex: 0,
        annotation: NOTE,
        contents: null,
      }),
      doc,
    );
    const bytes = await savedBytes(doc);
    const pdf = (await RawPdf.parse(bytes))!;
    expect(contents(pdf, NOTE)).toBeNull();
    expect(contents(pdf, POPUP)).toBeNull();

    const reopened = await open(bytes);
    expect(
      taggableComments(reopened, 0).map((comment) => comment.annotation),
    ).toEqual([STAMP]);
  });

  test("leaves popups out of the tree in a file the save claims PDF/UA-2 for", async () => {
    const doc = await open(untaggedPdf());
    doc.setConformanceClaim(2);
    autoTag(doc);

    const edited = doc.annotationEdits().map((edit) => edit.annotation);
    expect(edited).toContain(NOTE);
    expect(edited).not.toContain(POPUP);
  });

  test("needs no tagging for a comment the file holds without its popup under PDF/UA-2", async () => {
    const doc = await open(taggedPdf({ held: true }));
    doc.setConformanceClaim(2);
    expect(
      taggableComments(doc, 0).map((comment) => comment.annotation),
    ).toEqual([STAMP]);
  });
});

describe("describing comments", () => {
  test("saves an edited description, and undoing it restores the file's", async () => {
    const doc = await open(taggedPdf({ held: true }));
    const history = new HistoryStack();
    history.execute(
      new SetCommentContentsCommand({
        pageIndex: 0,
        annotation: NOTE,
        contents: "Check the totals add up",
      }),
      doc,
    );
    expect(contents(await saved(doc), NOTE)).toBe("Check the totals add up");
    history.undo(doc);
    expect(doc.annotationEdits()).toEqual([]);
  });

  test("removes a description with null", async () => {
    const doc = await open(taggedPdf({ held: true }));
    new HistoryStack().execute(
      new SetCommentContentsCommand({
        pageIndex: 0,
        annotation: NOTE,
        contents: null,
      }),
      doc,
    );
    expect(contents(await saved(doc), NOTE)).toBeNull();
  });

  test("refuses an annotation that is not a comment on the page", async () => {
    const doc = await open(taggedPdf());
    expect(() =>
      new HistoryStack().execute(
        new SetCommentContentsCommand({
          pageIndex: 0,
          annotation: LINK,
          contents: "Example",
        }),
        doc,
      ),
    ).toThrow();
  });
});

describe("reviewing comments and form fields", () => {
  test("lists them in reading order, each still to do until tagged and described", async () => {
    const { doc, pages } = await openInStore(taggedPdf());
    const annotationItems = () =>
      reviewItems(doc, pages())
        .filter((item) => item.kind !== "text")
        .map(({ kind, status }) => ({ kind, status }));
    expect(annotationItems()).toEqual([
      { kind: "comment", status: "todo" },
      { kind: "formField", status: "todo" },
      { kind: "comment", status: "todo" },
    ]);

    autoTag(doc);
    expect(annotationItems()).toEqual([
      { kind: "comment", status: "done" },
      { kind: "formField", status: "todo" },
      { kind: "comment", status: "todo" },
    ]);
  });
});

describe("comments in a word processor's tagged export", () => {
  const SAMPLE = path.join(
    import.meta.dirname,
    "../../../tests/test-fixtures/tagged-sample.pdf",
  );
  const PAGE = 1;

  async function sampleBytes(): Promise<Uint8Array> {
    return new Uint8Array(await readFile(SAMPLE));
  }

  async function openSample(): Promise<EditorDocument> {
    const doc = await EditorDocument.open(await sampleBytes());
    opened.push(doc);
    PdfiumTextReader.populate(doc, doc.page(PAGE));
    return doc;
  }

  test("reads the note its Annot holds, and the three comments nothing holds", async () => {
    const bytes = await sampleBytes();
    const comments = (await readFileStructure(bytes))!.comments.get(PAGE)!;
    expect(
      comments.map(({ subtype, contents, holder }) => ({
        subtype,
        contents,
        held: holder !== null,
      })),
    ).toEqual([
      {
        subtype: "Text",
        contents: "Sales expect both contracts to close in October.",
        held: true,
      },
      {
        subtype: "Highlight",
        contents: "Confirm this figure with finance before release.",
        held: false,
      },
      {
        subtype: "FreeText",
        contents: "Rerun once the Atlas invoices are in.",
        held: false,
      },
      { subtype: "Stamp", contents: null, held: false },
    ]);
    const pdf = (await RawPdf.parse(bytes))!;
    const annot = pdf.objectBody(Number(comments[0].holder))!;
    expect(pdf.dictName(annot, "S")).toBe("Annot");
    expect(comments[0].popup).toMatchObject({ contents: null, holder: null });
  });

  test("gives the review each comment PDFium draws, the note still to tag for its popup", async () => {
    const doc = await openSample();
    expect(
      doc.page(PAGE).annotations.map((box) => {
        const comment = annotationAccessibility(doc, PAGE, box);
        if (comment.kind !== "editable")
          throw new Error(`no comment ${box.id}`);
        const { tagged, description } = comment;
        return { kind: box.kind, tagged, description };
      }),
    ).toEqual([
      {
        kind: "comment",
        tagged: false,
        description: "Sales expect both contracts to close in October.",
      },
      {
        kind: "comment",
        tagged: false,
        description: "Confirm this figure with finance before release.",
      },
      {
        kind: "freetext",
        tagged: false,
        description: "Rerun once the Atlas invoices are in.",
      },
      { kind: "stamp", tagged: false, description: null },
    ]);
  });

  test("tags each comment nothing holds after the text it sits by, and puts the note's popup in the note's Annot", async () => {
    const comments = (await readFileStructure(
      await sampleBytes(),
    ))!.comments.get(PAGE)!;
    const doc = await openSample();
    const history = new HistoryStack();
    for (const { annotation } of taggableComments(doc, PAGE)) {
      history.execute(
        new TagCommentCommand({ pageIndex: PAGE, annotation }),
        doc,
      );
    }
    expect(taggableComments(doc, PAGE)).toEqual([]);

    const pdf = await saved(doc);
    expect(kidsOf(pdf, documentElement(pdf)).slice(3, 23)).toEqual([
      "/H2",
      "/Annot", // the stamp
      "/P",
      "/H3",
      "/P",
      "/Annot", // the highlight
      "/H3",
      "/P",
      "/Annot", // the note
      "/P",
      "/H5",
      "/Callout",
      "/P",
      "/L",
      "/H2",
      "/P",
      "/Code",
      "/Annot", // the free-text note
      "/P",
      "/Note",
    ]);
    const [note, ...others] = comments;
    for (const { annotation } of others) {
      expect(kidsOf(pdf, holder(pdf, annotation)!)).toEqual([
        `OBJR ${annotation}`,
      ]);
    }
    expect(holder(pdf, note.annotation)).toBe(Number(note.holder));
    expect(kidsOf(pdf, Number(note.holder))).toEqual([
      `OBJR ${note.annotation}`,
      `OBJR ${note.popup!.annotation}`,
    ]);
  });
});
