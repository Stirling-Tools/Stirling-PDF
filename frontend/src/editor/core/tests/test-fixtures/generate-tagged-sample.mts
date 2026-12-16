// Generates `tagged-sample.pdf`: a report tagged the way a word processor's
// accessible export tags one, for testing the text editor's tagging.
//
// Tests assert on its pages' content, MCIDs and object numbers, so add a new
// page after the existing ones rather than changing them, and keep headings to
// pages 1 and 2: tests assert on the outline those give.
//
// Run with: npx tsx generate-tagged-sample.mts
import process from "node:process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFFont,
  type PDFObject,
  type PDFPage,
  PDFRawStream,
  type PDFRef,
  PDFString,
  StandardFonts,
  type PDFContext,
} from "@cantoo/pdf-lib";

const __dirname = dirname(fileURLToPath(import.meta.url));

const CHART_WIDTH = 120;
const CHART_HEIGHT = 80;
/** Revenue for four regions, as bar heights in pixels. */
const BAR_HEIGHTS = [42, 30, 56, 22];

/**
 * RGB samples of a bar chart, top row first: four bars on a pair of axes over
 * light gridlines, so the figure's description describes what it shows.
 */
function barChartPixels(): Uint8Array {
  const pixels = new Uint8Array(CHART_WIDTH * CHART_HEIGHT * 3).fill(255);
  const paint = (x: number, y: number, rgb: [number, number, number]) => {
    pixels.set(rgb, (y * CHART_WIDTH + x) * 3);
  };
  const baseline = CHART_HEIGHT - 8;
  for (let y = baseline - 15; y > 6; y -= 15) {
    for (let x = 9; x < CHART_WIDTH - 6; x++) paint(x, y, [225, 225, 225]);
  }
  BAR_HEIGHTS.forEach((height, i) => {
    const left = 16 + i * 26;
    for (let y = baseline - height; y < baseline; y++) {
      for (let x = left; x < left + 18; x++) paint(x, y, [59, 130, 246]);
    }
  });
  for (let x = 8; x < CHART_WIDTH - 6; x++) paint(x, baseline, [90, 90, 90]);
  for (let y = 6; y <= baseline; y++) paint(8, y, [90, 90, 90]);
  return pixels;
}

interface Font {
  /** The page's resource name for it. */
  name: string;
  pdf: PDFFont;
}

function show(font: Font, size: number, x: number, y: number, text: string) {
  const encoded = font.pdf.encodeText(text).toString();
  return `BT /${font.name} ${size} Tf ${x.toFixed(2)} ${y} Td ${encoded} Tj ET`;
}

/**
 * One kid of a structure element: an MCID on its page, a child element, or an
 * OBJR naming an annotation.
 */
type Kid = number | PDFRef | PDFDict;

interface PendingElement {
  ref: PDFRef;
  type: string;
  parent: PDFRef;
  page: PDFRef | null;
  kids: Kid[];
  extra: Record<string, PDFObject>;
  attached: boolean;
}

/**
 * Builds the structure tree alongside each page's content, so an element's
 * /K, the content's MCIDs and the ParentTree cannot disagree.
 */
class StructureBuilder {
  readonly rootRef: PDFRef;
  private readonly elements: PendingElement[] = [];
  private readonly byRef = new Map<PDFRef, PendingElement>();
  /** Per page, in StructParents order: the element owning each MCID. */
  private readonly owners: PDFRef[][] = [];
  /** Annotations elements hold, keyed in the ParentTree after every page. */
  private readonly held: { annotation: PDFRef; owner: PDFRef }[] = [];

  constructor(private readonly ctx: PDFContext) {
    this.rootRef = ctx.nextRef();
  }

  element(
    type: string,
    parent: PDFRef,
    page: PDFPage | null,
    extra: Record<string, PDFObject> = {},
  ): PDFRef {
    const ref = this.ctx.nextRef();
    const pending = {
      ref,
      type,
      parent,
      page: page?.ref ?? null,
      kids: [],
      extra,
      attached: false,
    };
    this.elements.push(pending);
    this.byRef.set(ref, pending);
    return ref;
  }

  /**
   * Joins the element to its parent's /K when its first content is drawn, not
   * when it is created, so a Link made before its paragraph's first words
   * still reads after them. With `after`, it reads straight after that
   * sibling instead of last.
   */
  private attach(el: PendingElement, after?: PDFRef): void {
    if (el.attached) return;
    el.attached = true;
    const parent = this.byRef.get(el.parent);
    if (!parent) return;
    this.attach(parent);
    if (after === undefined) {
      parent.kids.push(el.ref);
      return;
    }
    const sibling = parent.kids.indexOf(after);
    if (sibling < 0) throw new Error(`${el.type} placed after a non-sibling`);
    parent.kids.splice(sibling + 1, 0, el.ref);
  }

  /** Start a page's content; its StructParents key is its index here. */
  page(page: PDFPage): TaggedContent {
    const owners: PDFRef[] = [];
    page.node.set(
      PDFName.of("StructParents"),
      PDFNumber.of(this.owners.length),
    );
    this.owners.push(owners);
    return new TaggedContent(owners, (owner, mcid) => {
      const el = this.byRef.get(owner)!;
      this.attach(el);
      el.kids.push(mcid);
    });
  }

  /**
   * Make `owner` hold `annotation`, which `page` lists in its /Annots. An
   * owner not yet in its parent reads after `after` when given.
   */
  holdAnnotation(
    owner: PDFRef,
    page: PDFPage,
    annotation: PDFRef,
    after?: PDFRef,
  ): void {
    const el = this.byRef.get(owner)!;
    this.attach(el, after);
    el.kids.push(this.ctx.obj({ Type: "OBJR", Obj: annotation, Pg: page.ref }));
    this.held.push({ annotation, owner });
  }

  finish(topLevel: PDFRef): void {
    const ctx = this.ctx;
    for (const el of this.elements) {
      ctx.assign(
        el.ref,
        ctx.obj({
          Type: "StructElem",
          S: el.type,
          P: el.parent,
          ...(el.page ? { Pg: el.page } : {}),
          K: el.kids.length === 1 ? el.kids[0] : el.kids,
          ...el.extra,
        }),
      );
    }
    const nums: PDFObject[] = [];
    this.owners.forEach((owners, key) => {
      nums.push(PDFNumber.of(key), ctx.obj(owners));
    });
    this.held.forEach(({ annotation, owner }, i) => {
      const key = this.owners.length + i;
      ctx
        .lookup(annotation, PDFDict)
        .set(PDFName.of("StructParent"), PDFNumber.of(key));
      nums.push(PDFNumber.of(key), owner);
    });
    ctx.assign(
      this.rootRef,
      ctx.obj({
        Type: "StructTreeRoot",
        K: topLevel,
        ParentTree: ctx.register(ctx.obj({ Nums: nums })),
        ParentTreeNextKey: this.owners.length + this.held.length,
      }),
    );
  }
}

/** One page's content stream, marking each tagged piece with the next MCID. */
class TaggedContent {
  private readonly ops: string[] = [];

  constructor(
    private readonly owners: PDFRef[],
    private readonly own: (owner: PDFRef, mcid: number) => void,
  ) {}

  /** `ops` as one marked-content sequence of `owner`, tagged `tag`. */
  mark(tag: string, owner: PDFRef, ops: string[]): void {
    const mcid = this.owners.length;
    this.owners.push(owner);
    this.own(owner, mcid);
    this.ops.push(`/${tag} <</MCID ${mcid}>> BDC`, ...ops, "EMC");
  }

  /**
   * One line of pieces set side by side from `x`, each its own sequence: how
   * an inline element sits inside its paragraph's line. Returns where each
   * piece starts and ends.
   */
  line(
    x: number,
    y: number,
    size: number,
    pieces: { tag: string; owner: PDFRef; font: Font; text: string }[],
  ): { left: number; right: number }[] {
    let at = x;
    return pieces.map((piece) => {
      this.mark(piece.tag, piece.owner, [
        show(piece.font, size, at, y, piece.text),
      ]);
      const left = at;
      at += piece.font.pdf.widthOfTextAtSize(piece.text, size);
      return { left, right: at };
    });
  }

  artifact(properties: string, ops: string[]): void {
    this.ops.push(`/Artifact <<${properties}>> BDC`, ...ops, "EMC");
  }

  untagged(ops: string[]): void {
    this.ops.push(...ops);
  }

  writeTo(ctx: PDFContext, page: PDFPage): void {
    const bytes = new TextEncoder().encode([...this.ops, ""].join("\n"));
    page.node.set(
      PDFName.of("Contents"),
      ctx.register(PDFRawStream.of(ctx.obj({ Length: bytes.length }), bytes)),
    );
  }
}

/**
 * A link annotation over `left`..`right` of the line set at baseline `y` in
 * `size` pt, added to the page's /Annots.
 */
function addLink(
  ctx: PDFContext,
  page: PDFPage,
  span: { left: number; right: number; y: number; size: number },
  extra: Record<string, PDFObject>,
): PDFRef {
  const { left, right, y, size } = span;
  return addAnnotation(
    ctx,
    page,
    ctx.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [left, y - 3, right, y + size - 2],
      Border: [0, 0, 0],
      P: page.ref,
      ...extra,
    }),
  );
}

/** Registers `annotation` and adds it to the end of the page's /Annots. */
function addAnnotation(
  ctx: PDFContext,
  page: PDFPage,
  annotation: PDFDict,
): PDFRef {
  const ref = ctx.register(annotation);
  const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of("Annots"), ctx.obj([ref]));
  return ref;
}

/**
 * A normal appearance `width` by `height` pt, drawn by `ops` from its
 * bottom-left corner and stretched over the annotation's /Rect.
 */
function appearance(
  ctx: PDFContext,
  width: number,
  height: number,
  ops: string[],
  resources: PDFDict = ctx.obj({}),
): PDFDict {
  const bytes = new TextEncoder().encode(ops.join("\n"));
  const stream = PDFRawStream.of(
    ctx.obj({
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, width, height],
      Resources: resources,
      Length: bytes.length,
    }),
    bytes,
  );
  return ctx.obj({ N: ctx.register(stream) });
}

/**
 * Page 2's comments, made after every other page so no earlier object number
 * moves. `highlight` is where the highlighted words sit; the note's Annot
 * joins `document` straight after `annotated`, the paragraph it comments on.
 */
function addComments(
  ctx: PDFContext,
  tree: StructureBuilder,
  page: PDFPage,
  fonts: { regular: Font; bold: Font },
  highlight: { left: number; right: number; y: number; size: number },
  { document, annotated }: { document: PDFRef; annotated: PDFRef },
): void {
  const fontResources = (font: Font) =>
    ctx.obj({ Font: { [font.name]: font.pdf.ref } });
  const comment = (
    subtype: string,
    rect: number[],
    extra: Record<string, PDFObject>,
  ) =>
    addAnnotation(
      ctx,
      page,
      ctx.obj({
        Type: "Annot",
        Subtype: subtype,
        Rect: rect,
        F: 4, // Print
        P: page.ref,
        ...extra,
      }),
    );

  const note = comment("Text", [520, 508, 540, 528], {
    Name: PDFName.of("Comment"),
    Contents: PDFString.of("Sales expect both contracts to close in October."),
    AP: appearance(ctx, 20, 20, [
      "1 0.85 0.3 rg 0.55 0.42 0.05 RG 0.8 w",
      "1.5 18.5 m 18.5 18.5 l 18.5 5.5 l 9 5.5 l 5 1.5 l 5 5.5 l 1.5 5.5 l h B",
      "4.5 15 m 15.5 15 l 4.5 12 m 15.5 12 l 4.5 9 m 11 9 l S",
    ]),
  });
  const popup = addAnnotation(
    ctx,
    page,
    ctx.obj({
      Type: "Annot",
      Subtype: "Popup",
      Rect: [400, 420, 590, 500],
      Parent: note,
      Open: false,
    }),
  );
  ctx.lookup(note, PDFDict).set(PDFName.of("Popup"), popup);
  tree.holdAnnotation(
    tree.element("Annot", document, page),
    page,
    note,
    annotated,
  );

  const { left, right, y, size } = highlight;
  const [bottom, top] = [y - 3, y + size - 1];
  comment("Highlight", [left, bottom, right, top], {
    QuadPoints: ctx.obj([left, top, right, top, left, bottom, right, bottom]),
    C: ctx.obj([1, 0.9, 0.2]),
    Contents: PDFString.of("Confirm this figure with finance before release."),
    AP: appearance(
      ctx,
      right - left,
      top - bottom,
      [
        "/Multiply gs 1 0.9 0.2 rg",
        `0 0 ${(right - left).toFixed(2)} ${top - bottom} re f`,
      ],
      ctx.obj({ ExtGState: { Multiply: { BM: "Multiply" } } }),
    ),
  });

  const rerun = "Rerun once the Atlas invoices are in.";
  comment("FreeText", [250, 234, 460, 254], {
    DA: PDFString.of(`/${fonts.regular.name} 10 Tf 0 0 0.6 rg`),
    Contents: PDFString.of(rerun),
    AP: appearance(
      ctx,
      210,
      20,
      [
        "0 0 0.6 RG 0.8 w 0.4 0.4 209.2 19.2 re S",
        "0 0 0.6 rg",
        show(fonts.regular, 10, 6, 6.5, rerun),
      ],
      fontResources(fonts.regular),
    ),
  });

  const draft = "DRAFT";
  const draftX = (100 - fonts.bold.pdf.widthOfTextAtSize(draft, 22)) / 2;
  comment("Stamp", [440, 690, 540, 726], {
    Name: PDFName.of("Draft"),
    AP: appearance(
      ctx,
      100,
      36,
      [
        "0.8 0.15 0.15 RG 2 w 1 1 98 34 re S",
        "0.8 0.15 0.15 rg",
        show(fonts.bold, 22, draftX, 10, draft),
      ],
      fontResources(fonts.bold),
    ),
  });
}

/** Where `word` sits in `text` set at `x` in `font` at `size` pt. */
function wordSpan(
  font: Font,
  size: number,
  x: number,
  text: string,
  word: string,
): { left: number; right: number } {
  const left =
    x + font.pdf.widthOfTextAtSize(text.slice(0, text.indexOf(word)), size);
  return { left, right: left + font.pdf.widthOfTextAtSize(word, size) };
}

/** The widget `page` lists last in its /Annots. */
function lastAnnotation(page: PDFPage): PDFRef {
  const annots = page.node.lookup(PDFName.of("Annots"), PDFArray);
  return annots.get(annots.size() - 1) as PDFRef;
}

/**
 * Page 3: labelled form fields, made after pages 1 and 2 are done so their
 * object numbers do not move.
 */
function addSignOffPage(
  doc: PDFDocument,
  tree: StructureBuilder,
  document: PDFRef,
  regular: Font,
): void {
  const ctx = doc.context;
  const form = doc.getForm();
  const third = doc.addPage([612, 792]);
  third.node.setFontDictionary(PDFName.of(regular.name), regular.pdf.ref);
  const content = tree.page(third);
  const paragraph = (x: number, y: number, text: string) =>
    content.mark("P", tree.element("P", document, third), [
      show(regular, 12, x, y, text),
    ]);
  const fieldX = 160;
  const textField = { width: 240, height: 20, font: regular.pdf };

  paragraph(72, 712, "Please complete this section before filing the report.");

  paragraph(72, 660, "Reviewed by:");
  const reviewer = form.createTextField("reviewer");
  reviewer.acroField.dict.set(PDFName.of("TU"), PDFString.of("Reviewer name"));
  reviewer.addToPage(third, { x: fieldX, y: 654, ...textField });
  tree.holdAnnotation(
    tree.element("Form", document, third),
    third,
    lastAnnotation(third),
  );

  paragraph(72, 624, "Department:");
  form
    .createTextField("department")
    .addToPage(third, { x: fieldX, y: 618, ...textField });

  form.createCheckBox("approved").addToPage(third, {
    x: 72,
    y: 570,
    width: 14,
    height: 14,
  });
  paragraph(94, 573, "Approved for release");

  content.artifact("/Type /Pagination", [show(regular, 10, 300, 40, "Page 3")]);
  content.writeTo(ctx, third);
  third.node.set(PDFName.of("Tabs"), PDFName.of("S"));
}

const TABLE_COLUMNS = [72, 260, 380];
const TABLE_RIGHT = 490;
const TABLE_ROW_HEIGHT = 20;

/** A Table attribute dictionary (ISO 32000-1 14.8.5.7) for a cell's /A. */
function tableAttributes(
  ctx: PDFContext,
  attributes: { Scope?: string; ColSpan?: number },
): Record<string, PDFObject> {
  return { A: ctx.obj({ O: "Table", ...attributes }) };
}

/** Page 5: tables of contents, a figure with an untagged caption, and a footnote. */
function addContentsPage(
  doc: PDFDocument,
  tree: StructureBuilder,
  document: PDFRef,
  regular: Font,
  bold: Font,
  chart: PDFRef,
): void {
  const ctx = doc.context;
  const fifth = doc.addPage([612, 792]);
  for (const font of [regular, bold]) {
    fifth.node.setFontDictionary(PDFName.of(font.name), font.pdf.ref);
  }
  fifth.node.setXObject(PDFName.of("Im1"), chart);
  const content = tree.page(fifth);
  const paragraph = (
    parent: PDFRef,
    font: Font,
    size: number,
    y: number,
    text: string,
  ) =>
    content.mark("P", tree.element("P", parent, fifth), [
      show(font, size, 72, y, text),
    ]);

  paragraph(document, bold, 16, 712, "Contents");
  paragraph(document, regular, 12, 684, "Regional performance ........ 2");
  paragraph(document, regular, 12, 656, "Sign-off ........ 3");
  content.untagged([
    show(regular, 12, 72, 628, "Regional revenue ........ 4"),
    show(regular, 12, 72, 600, "Headcount ........ 4"),
  ]);

  paragraph(document, bold, 16, 560, "Figures");
  const figures = tree.element("TOC", document, fifth);
  for (const [y, text] of [
    [532, "Figure 1: Revenue by region ........ 1"],
    [504, "Figure 2: Revenue by region, Q3 ........ 5"],
  ] as const) {
    paragraph(tree.element("TOCI", figures, fifth), regular, 12, y, text);
  }

  content.mark(
    "Figure",
    tree.element("Figure", document, fifth, {
      Alt: PDFString.of("Bar chart of Q3 revenue by region"),
    }),
    ["q 120 0 0 80 72 380 cm /Im1 Do Q"],
  );
  content.untagged([
    show(regular, 10, 72, 364, "Figure 2: Revenue by region, Q3 2026."),
  ]);

  paragraph(
    document,
    regular,
    12,
    320,
    "Revenue figures exclude one-off licence income [1].",
  );
  // PDF/UA-1 (7.9) requires a Note to carry an ID.
  content.mark(
    "Note",
    tree.element("Note", document, fifth, {
      ID: PDFString.of("note-licence-income"),
    }),
    [
      show(
        regular,
        9,
        72,
        96,
        "[1] One-off licence income was $0.3 million in Q3.",
      ),
    ],
  );

  content.artifact("/Type /Pagination", [show(regular, 10, 300, 40, "Page 5")]);
  content.writeTo(ctx, fifth);
}

/**
 * Page 4: a tagged table and an untagged one, made after pages 1 to 3 so
 * their object numbers do not move.
 */
function addTablesPage(
  doc: PDFDocument,
  tree: StructureBuilder,
  document: PDFRef,
  regular: Font,
  bold: Font,
): void {
  const ctx = doc.context;
  const fourth = doc.addPage([612, 792]);
  for (const font of [regular, bold]) {
    fourth.node.setFontDictionary(PDFName.of(font.name), font.pdf.ref);
  }
  const content = tree.page(fourth);
  const title = (y: number, text: string) =>
    content.mark("P", tree.element("P", document, fourth), [
      show(bold, 16, 72, y, text),
    ]);

  title(712, "Regional revenue");
  const table = tree.element("Table", document, fourth);
  const head = tree.element("THead", table, fourth);
  const body = tree.element("TBody", table, fourth);
  const top = 680;
  const cell = (
    row: PDFRef,
    type: "TH" | "TD",
    attributes: { Scope?: string; ColSpan?: number } | null,
    font: Font,
    x: number,
    y: number,
    text: string,
  ) =>
    content.mark(
      type,
      tree.element(
        type,
        row,
        fourth,
        attributes ? tableAttributes(ctx, attributes) : {},
      ),
      [show(font, 11, x, y, text)],
    );

  const headerRow = tree.element("TR", head, fourth);
  // No /Scope: the corner a checker asks to be given one.
  cell(headerRow, "TH", null, bold, TABLE_COLUMNS[0], top, "Region");
  cell(
    headerRow,
    "TH",
    { Scope: "Column" },
    bold,
    TABLE_COLUMNS[1],
    top,
    "Q2 2026",
  );
  cell(
    headerRow,
    "TH",
    { Scope: "Column" },
    bold,
    TABLE_COLUMNS[2],
    top,
    "Q3 2026",
  );
  const figures: [string, string, string][] = [
    ["North America", "$3.6M", "$4.2M"],
    ["Europe", "$2.9M", "$3.1M"],
  ];
  figures.forEach(([region, q2, q3], i) => {
    const y = top - (i + 1) * TABLE_ROW_HEIGHT;
    const row = tree.element("TR", body, fourth);
    cell(row, "TH", { Scope: "Row" }, regular, TABLE_COLUMNS[0], y, region);
    cell(row, "TD", null, regular, TABLE_COLUMNS[1], y, q2);
    cell(row, "TD", null, regular, TABLE_COLUMNS[2], y, q3);
  });
  const spanY = top - 3 * TABLE_ROW_HEIGHT;
  const spanRow = tree.element("TR", body, fourth);
  cell(
    spanRow,
    "TH",
    { Scope: "Row" },
    regular,
    TABLE_COLUMNS[0],
    spanY,
    "Latin America",
  );
  cell(
    spanRow,
    "TD",
    { ColSpan: 2 },
    regular,
    TABLE_COLUMNS[1],
    spanY,
    "Not reported until Q4",
  );

  const rules: string[] = ["q 0.5 w 0.4 G"];
  for (let i = 0; i <= 4; i++) {
    const y = top + 14 - i * TABLE_ROW_HEIGHT;
    rules.push(`${TABLE_COLUMNS[0] - 6} ${y} m ${TABLE_RIGHT} ${y} l S`);
  }
  const bottom = top + 14 - 4 * TABLE_ROW_HEIGHT;
  for (const x of [TABLE_COLUMNS[0] - 6, TABLE_COLUMNS[1] - 6, TABLE_RIGHT]) {
    rules.push(`${x} ${top + 14} m ${x} ${bottom} l S`);
  }
  // The merged cell has no line between its two columns.
  const split = TABLE_COLUMNS[2] - 6;
  rules.push(`${split} ${top + 14} m ${split} ${spanY + 14} l S`);
  rules.push("Q");
  content.artifact("/Type /Layout", rules);
  content.mark("Caption", tree.element("Caption", table, fourth), [
    show(
      regular,
      9,
      72,
      bottom - 16,
      "Table 1: Revenue by region, in US dollars.",
    ),
  ]);

  title(540, "Headcount");
  const headcount = [
    ["Team", "2025", "2026"],
    ["Sales", "24", "31"],
    ["Engineering", "58", "66"],
    ["Support", "17", "19"],
  ];
  content.untagged(
    headcount.flatMap((row, r) =>
      row.map((text, c) =>
        show(
          r === 0 ? bold : regular,
          11,
          TABLE_COLUMNS[c],
          512 - r * 18,
          text,
        ),
      ),
    ),
  );

  content.artifact("/Type /Pagination", [show(regular, 10, 300, 40, "Page 4")]);
  content.writeTo(ctx, fourth);
}

async function main() {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const regular: Font = {
    name: "F1",
    pdf: await doc.embedFont(StandardFonts.Helvetica),
  };
  const bold: Font = {
    name: "F2",
    pdf: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const mono: Font = {
    name: "F3",
    pdf: await doc.embedFont(StandardFonts.Courier),
  };
  const italic: Font = {
    name: "F4",
    pdf: await doc.embedFont(StandardFonts.HelveticaOblique),
  };

  const tree = new StructureBuilder(ctx);
  const document = tree.element("Document", tree.rootRef, null);

  const first = doc.addPage([612, 792]);
  first.node.setFontDictionary(PDFName.of("F1"), regular.pdf.ref);
  first.node.setFontDictionary(PDFName.of("F2"), bold.pdf.ref);
  // Drawn at one pixel per point, matching the 120x80 box the content places it in.
  const image = ctx.register(
    ctx.flateStream(barChartPixels(), {
      Type: "XObject",
      Subtype: "Image",
      Width: CHART_WIDTH,
      Height: CHART_HEIGHT,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
    }),
  );
  first.node.setXObject(PDFName.of("Im1"), image);

  const one = tree.page(first);
  one.mark("H1", tree.element("H1", document, first), [
    "BT /F2 28 Tf 72 700 Td (Quarterly report) Tj ET",
  ]);
  one.mark("P", tree.element("P", document, first), [
    "BT /F1 14 Tf 72 660 Td (Revenue grew in every region this quarter,) Tj ET",
    "BT /F1 14 Tf 72 642 Td (led by demand for the new product line.) Tj ET",
  ]);
  one.mark(
    "Figure",
    tree.element("Figure", document, first, {
      Alt: PDFString.of("Bar chart of revenue by region"),
    }),
    ["q 120 0 0 80 72 520 cm /Im1 Do Q"],
  );
  one.artifact("/Type /Pagination", ["BT /F1 10 Tf 300 40 Td (Page 1) Tj ET"]);
  one.writeTo(ctx, first);

  const second = doc.addPage([612, 792]);
  for (const font of [regular, bold, mono, italic]) {
    second.node.setFontDictionary(PDFName.of(font.name), font.pdf.ref);
  }
  const two = tree.page(second);
  const el = (type: string, extra?: Record<string, PDFObject>) =>
    tree.element(type, document, second, extra);
  const block = (
    tag: string,
    font: Font,
    size: number,
    y: number,
    text: string,
  ) => two.mark(tag, el(tag), [show(font, size, 72, y, text)]);

  two.artifact("/Type /Pagination /Subtype /Header", [
    show(regular, 9, 72, 750, "Acme Corp  |  Q3 2026 quarterly report"),
  ]);

  block("H2", bold, 20, 700, "Regional performance");
  const intro = el("P");
  two.mark("P", intro, [
    show(
      regular,
      12,
      72,
      672,
      "All three regions beat their revenue targets. The detailed figures",
    ),
  ]);
  const appendixLink = tree.element("Link", intro, second);
  const [, appendix] = two.line(72, 656, 12, [
    { tag: "P", owner: intro, font: regular, text: "are in the " },
    { tag: "Link", owner: appendixLink, font: regular, text: "appendix" },
    {
      tag: "P",
      owner: intro,
      font: regular,
      text: " at the end of this report.",
    },
  ]);

  block("H3", bold, 16, 620, "North America");
  const growthLine =
    "Revenue rose 18% to $4.2 million, driven by enterprise renewals";
  const atlasLine = "and the launch of the Atlas product line in Canada.";
  two.mark("P", el("P"), [
    show(regular, 12, 72, 598, growthLine),
    show(regular, 12, 72, 582, atlasLine),
  ]);

  block("H3", bold, 16, 548, "Europe");
  const europe = el("P");
  two.mark("P", europe, [
    show(
      regular,
      12,
      72,
      526,
      "Growth slowed to 6% as two large contracts moved into the fourth",
    ),
  ]);
  const quote = tree.element("Quote", europe, second);
  two.line(72, 510, 12, [
    {
      tag: "P",
      owner: europe,
      font: regular,
      text: "quarter. Our regional director called it ",
    },
    {
      tag: "Quote",
      owner: quote,
      font: italic,
      text: "“a timing issue, not a demand issue.”",
    },
  ]);
  const local = el("P");
  const term = tree.element("Span", local, second, {
    Lang: PDFString.of("de-DE"),
  });
  two.line(72, 488, 12, [
    {
      tag: "P",
      owner: local,
      font: regular,
      text: "German subsidiaries report this line as ",
    },
    { tag: "Span", owner: term, font: italic, text: "Umsatzerlöse" },
    { tag: "P", owner: local, font: regular, text: "." },
  ]);

  // H3 to H5: the skipped level a checker flags.
  block("H5", bold, 13, 456, "Outlook");
  // The RoleMap names no Callout: a custom role a checker reports as unmapped.
  block(
    "Callout",
    bold,
    14,
    434,
    "Pipeline for Q4 is up 25% on the same point last year.",
  );
  block("P", regular, 12, 408, "Priorities for next quarter:");
  const list = el("L", { A: ctx.obj({ O: "List", ListNumbering: "Decimal" }) });
  const priorities = [
    "Close the two delayed European contracts.",
    "Expand the Atlas pilot to three more enterprise customers.",
    "Hire a second account manager for the Canadian market.",
  ];
  priorities.forEach((text, i) => {
    const item = tree.element("LI", list, second);
    const y = 388 - i * 18;
    two.line(84, y, 12, [
      {
        tag: "Lbl",
        owner: tree.element("Lbl", item, second),
        font: regular,
        text: `${i + 1}.  `,
      },
      {
        tag: "LBody",
        owner: tree.element("LBody", item, second),
        font: regular,
        text,
      },
    ]);
  });

  block("H2", bold, 20, 306, "Appendix: method");
  block(
    "P",
    regular,
    12,
    282,
    "Figures come from the finance warehouse, using this query:",
  );
  two.mark("Code", el("Code"), [
    show(mono, 10, 84, 260, "SELECT region, SUM(amount) AS revenue"),
    show(mono, 10, 84, 246, "FROM invoices"),
    show(mono, 10, 84, 232, "WHERE quarter = '2026-Q3'"),
    show(mono, 10, 84, 218, "GROUP BY region;"),
  ]);
  block(
    "P",
    regular,
    12,
    192,
    "All amounts are in US dollars and exclude sales tax.",
  );

  // PDF/UA-1 (7.9) requires a Note to carry an ID.
  two.mark("Note", el("Note", { ID: PDFString.of("note-unaudited") }), [
    show(
      regular,
      9,
      72,
      96,
      "Note: these figures are unaudited and may change before the annual report.",
    ),
  ]);
  two.untagged([show(regular, 8, 72, 72, "Confidential - internal use only")]);
  two.artifact("/Type /Pagination", [show(regular, 10, 300, 40, "Page 2")]);
  two.writeTo(ctx, second);

  // Made after the page's content and elements, so their object numbers do
  // not move.
  tree.holdAnnotation(
    appendixLink,
    second,
    addLink(
      ctx,
      second,
      { ...appendix, y: 656, size: 12 },
      {
        Contents: PDFString.of("Appendix: method"),
        Dest: ctx.obj([second.ref, "XYZ", 72, 330, 0]),
      },
    ),
  );
  addLink(
    ctx,
    second,
    { ...wordSpan(regular, 12, 72, atlasLine, "Atlas"), y: 582, size: 12 },
    {
      A: ctx.obj({ S: "URI", URI: PDFString.of("https://example.com/atlas") }),
    },
  );
  second.node.set(PDFName.of("Tabs"), PDFName.of("S"));

  addSignOffPage(doc, tree, document, regular);
  addTablesPage(doc, tree, document, regular, bold);
  addComments(
    ctx,
    tree,
    second,
    { regular, bold },
    {
      ...wordSpan(
        regular,
        12,
        72,
        growthLine,
        "Revenue rose 18% to $4.2 million",
      ),
      y: 598,
      size: 12,
    },
    { document, annotated: europe },
  );
  addContentsPage(doc, tree, document, regular, bold, image);

  tree.finish(document);

  doc.catalog.set(PDFName.of("StructTreeRoot"), tree.rootRef);
  doc.catalog.set(PDFName.of("MarkInfo"), ctx.obj({ Marked: true }));
  doc.catalog.set(PDFName.of("Lang"), PDFString.of("en-US"));
  doc.setTitle("Quarterly report");

  // addToPage drew each field's appearance in the page's own font; refreshing
  // them here would embed a second Helvetica for nothing.
  const bytes = await doc.save({ updateFieldAppearances: false });
  const out = join(__dirname, "tagged-sample.pdf");
  writeFileSync(out, bytes);
  console.log(`wrote ${out} (${bytes.length} bytes)`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
