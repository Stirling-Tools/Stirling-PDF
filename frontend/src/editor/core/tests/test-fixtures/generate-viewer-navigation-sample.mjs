// Generates the viewer fixtures described in helpers/viewer.ts.
// Each page is filled across its top half with its own colour, so a spec can
// tell from screen pixels which page is showing, whatever engine drew it.
//
// Run with: node generate-viewer-navigation-sample.mjs
import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
} from "@cantoo/pdf-lib";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Kept in step with PAGE_COLOURS in helpers/viewer.ts.
const PAGE_COLOURS = [
  [220, 40, 40],
  [240, 150, 20],
  [40, 170, 60],
  [20, 160, 170],
  [40, 70, 220],
  [150, 50, 190],
];

const OUTLINE = [
  {
    title: "Chapter 1",
    page: 0,
    children: [
      { title: "Section 1.1", page: 1 },
      { title: "Section 1.2", page: 2 },
    ],
  },
  {
    title: "Chapter 2",
    page: 3,
    children: [{ title: "Section 2.1", page: 5 }],
  },
];

/** Writes `items` as an outline level under `parent`; returns [first, last, count]. */
function addOutlineLevel(doc, pages, parentRef, items) {
  const refs = items.map(() => doc.context.nextRef());
  let count = 0;
  items.forEach((item, index) => {
    const dict = {
      Title: PDFString.of(item.title),
      Parent: parentRef,
      Dest: [pages[item.page].ref, PDFName.of("Fit")],
    };
    if (index > 0) dict.Prev = refs[index - 1];
    if (index < items.length - 1) dict.Next = refs[index + 1];
    if (item.children?.length) {
      const [first, last, childCount] = addOutlineLevel(
        doc,
        pages,
        refs[index],
        item.children,
      );
      dict.First = first;
      dict.Last = last;
      dict.Count = childCount;
      count += childCount;
    }
    doc.context.assign(refs[index], doc.context.obj(dict));
    count += 1;
  });
  return [refs[0], refs[refs.length - 1], count];
}

async function navigationSample() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);

  const pages = addColouredPages(doc, font, PAGE_COLOURS);

  const outlinesRef = doc.context.nextRef();
  const [first, last, count] = addOutlineLevel(
    doc,
    pages,
    outlinesRef,
    OUTLINE,
  );
  doc.context.assign(
    outlinesRef,
    doc.context.obj({
      Type: "Outlines",
      First: first,
      Last: last,
      Count: count,
    }),
  );
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);

  await doc.attach(
    new TextEncoder().encode("Attached notes for the viewer spec.\n"),
    "notes.txt",
    {
      mimeType: "text/plain",
      description: "Plain text notes",
    },
  );
  await doc.attach(
    new TextEncoder().encode("name,value\nalpha,1\nbeta,2\n"),
    "data.csv",
    {
      mimeType: "text/csv",
      description: "A small table",
    },
  );

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "viewer-navigation-sample.pdf"), bytes);
  console.log(`wrote viewer-navigation-sample.pdf (${bytes.length} B)`);
}

/** One page per colour, each filled across its top half. */
function addColouredPages(doc, font, colours) {
  return colours.map(([r, g, b], index) => {
    const page = doc.addPage([595, 842]);
    page.drawRectangle({
      x: 0,
      y: 421,
      width: 595,
      height: 421,
      color: rgb(r / 255, g / 255, b / 255),
    });
    page.drawText(`Page ${index + 1}`, { x: 60, y: 300, size: 48, font });
    return page;
  });
}

async function outlineSample() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = addColouredPages(doc, font, PAGE_COLOURS.slice(0, 4));

  doc.catalog.set(
    PDFName.of("Names"),
    doc.context.obj({
      Dests: doc.context.obj({
        Names: [
          PDFString.of("chapter-four"),
          doc.context.obj([pages[3].ref, PDFName.of("Fit")]),
        ],
      }),
    }),
  );

  const outlinesRef = doc.context.nextRef();
  const items = [
    {
      Title: PDFString.of("Action bookmark"),
      A: { S: "GoTo", D: [pages[2].ref, PDFName.of("Fit")] },
    },
    { Title: PDFString.of(""), Dest: [pages[1].ref, PDFName.of("Fit")] },
    {
      Title: PDFString.of("Named bookmark"),
      Dest: PDFString.of("chapter-four"),
    },
    {
      Title: PDFString.of("Website"),
      A: { S: "URI", URI: PDFString.of("https://example.com/viewer-spec") },
    },
  ];
  const refs = items.map(() => doc.context.nextRef());
  items.forEach((item, index) => {
    const dict = { ...item, Parent: outlinesRef };
    if (index > 0) dict.Prev = refs[index - 1];
    if (index < items.length - 1) dict.Next = refs[index + 1];
    doc.context.assign(refs[index], doc.context.obj(dict));
  });
  doc.context.assign(
    outlinesRef,
    doc.context.obj({
      Type: "Outlines",
      First: refs[0],
      Last: refs[refs.length - 1],
      Count: refs.length,
    }),
  );
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "viewer-outline-sample.pdf"), bytes);
  console.log(`wrote viewer-outline-sample.pdf (${bytes.length} B)`);
}

/** Registers a layer (optional content group) named `name`. */
function addLayer(doc, name) {
  return doc.context.register(
    doc.context.obj({ Type: "OCG", Name: PDFString.of(name) }),
  );
}

/** Draws each box inside the marked-content section of its layer. */
function drawLayerBoxes(doc, page, boxes) {
  const properties = {};
  const content = [];
  boxes.forEach(({ layer, colour, y }, index) => {
    properties[`OC${index}`] = layer;
    content.push(
      `/OC /OC${index} BDC`,
      `${colour} rg 60 ${y} 475 180 re f`,
      "EMC",
    );
  });
  page.node.set(
    PDFName.of("Resources"),
    doc.context.obj({ Properties: properties }),
  );
  page.node.set(
    PDFName.of("Contents"),
    doc.context.register(doc.context.flateStream(content.join("\n"))),
  );
}

async function nestedLayersSample() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const red = addLayer(doc, "Red box");
  const green = addLayer(doc, "Green box");
  const blue = addLayer(doc, "Blue box");
  doc.catalog.set(
    PDFName.of("OCProperties"),
    doc.context.obj({
      OCGs: [red, green, blue],
      // An array led by a text string is a labelled group of layers.
      D: {
        Order: [[PDFString.of("Shapes"), red, blue], green],
        ON: [red, blue],
        OFF: [green],
      },
    }),
  );
  drawLayerBoxes(doc, page, [
    { layer: red, colour: "0.86 0.16 0.16", y: 600 },
    { layer: green, colour: "0.16 0.67 0.24", y: 330 },
    { layer: blue, colour: "0.16 0.27 0.86", y: 60 },
  ]);

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "layers-nested-sample.pdf"), bytes);
  console.log(`wrote layers-nested-sample.pdf (${bytes.length} B)`);
}

async function lockedLayersSample() {
  const doc = await PDFDocument.load(
    readFileSync(join(__dirname, "layers-sample.pdf")),
  );
  doc.encrypt({ userPassword: "layers-test", ownerPassword: "layers-owner" });
  const bytes = await doc.save();
  writeFileSync(join(__dirname, "encrypted-layers.pdf"), bytes);
  console.log(`wrote encrypted-layers.pdf (${bytes.length} B)`);
}

async function portfolioSample() {
  const member = await PDFDocument.create();
  const memberFont = await member.embedFont(StandardFonts.HelveticaBold);
  addColouredPages(member, memberFont, [PAGE_COLOURS[2]]);

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.addPage([595, 842]).drawText("Portfolio cover", {
    x: 60,
    y: 700,
    size: 36,
    font,
  });
  await doc.attach(await member.save(), "cover-letter.pdf", {
    mimeType: "application/pdf",
  });
  await doc.attach(
    new TextEncoder().encode("not really a zip, only its bytes matter"),
    "archive.zip",
    { mimeType: "application/zip" },
  );
  doc.catalog.set(PDFName.of("Collection"), doc.context.obj({}));

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "viewer-portfolio-sample.pdf"), bytes);
  console.log(`wrote viewer-portfolio-sample.pdf (${bytes.length} B)`);
}

async function layersSample() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);

  const red = doc.context.register(
    doc.context.obj({ Type: "OCG", Name: PDFString.of("Red box") }),
  );
  const blue = doc.context.register(
    doc.context.obj({ Type: "OCG", Name: PDFString.of("Blue box") }),
  );
  doc.catalog.set(
    PDFName.of("OCProperties"),
    doc.context.obj({
      OCGs: [red, blue],
      D: { Order: [red, blue], ON: [red, blue], OFF: [] },
    }),
  );

  page.node.set(
    PDFName.of("Resources"),
    doc.context.obj({ Properties: { OCRed: red, OCBlue: blue } }),
  );
  // Each box sits in its own marked-content section tied to its group.
  const content = [
    "/OC /OCRed BDC",
    "0.86 0.16 0.16 rg 60 480 475 300 re f",
    "EMC",
    "/OC /OCBlue BDC",
    "0.16 0.27 0.86 rg 60 80 475 300 re f",
    "EMC",
  ].join("\n");
  page.node.set(
    PDFName.of("Contents"),
    doc.context.register(doc.context.flateStream(content)),
  );

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "layers-sample.pdf"), bytes);
  console.log(`wrote layers-sample.pdf (${bytes.length} B)`);
}

/** Pages a thumbnail must not draw as plain portrait: landscape, rotated, a form field. */
async function pageShapesSample() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const [portrait, landscape, rotated, form] = PAGE_COLOURS;
  addColouredPages(doc, font, [portrait]);

  const wide = doc.addPage([842, 595]);
  wide.drawRectangle({
    x: 0,
    y: 297,
    width: 842,
    height: 298,
    color: rgb(...landscape.map((c) => c / 255)),
  });

  const [turned] = addColouredPages(doc, font, [rotated]);
  turned.setRotation(degrees(90));

  const formPage = doc.addPage([595, 842]);
  const field = doc.getForm().createTextField("filled");
  field.setText("Filled in");
  field.addToPage(formPage, {
    x: 0,
    y: 421,
    width: 595,
    height: 421,
    borderWidth: 0,
    backgroundColor: rgb(...form.map((c) => c / 255)),
    font,
  });
  field.setFontSize(12);

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "viewer-page-shapes-sample.pdf"), bytes);
  console.log(`wrote viewer-page-shapes-sample.pdf (${bytes.length} B)`);
}

/** Bookmarks into another file and to a script URL. */
async function linkTargetsSample() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  addColouredPages(doc, font, PAGE_COLOURS.slice(0, 2));

  const outlinesRef = doc.context.nextRef();
  const items = [
    {
      Title: PDFString.of("Other file"),
      A: {
        S: "GoToR",
        F: PDFString.of("other.pdf"),
        D: [1, PDFName.of("Fit")],
      },
    },
    {
      Title: PDFString.of("Script link"),
      A: { S: "URI", URI: PDFString.of("javascript:alert(1)") },
    },
  ];
  const refs = items.map(() => doc.context.nextRef());
  items.forEach((item, index) => {
    const dict = { ...item, Parent: outlinesRef };
    if (index > 0) dict.Prev = refs[index - 1];
    if (index < items.length - 1) dict.Next = refs[index + 1];
    doc.context.assign(refs[index], doc.context.obj(dict));
  });
  doc.context.assign(
    outlinesRef,
    doc.context.obj({
      Type: "Outlines",
      First: refs[0],
      Last: refs[refs.length - 1],
      Count: refs.length,
    }),
  );
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);

  const bytes = await doc.save();
  writeFileSync(join(__dirname, "viewer-link-targets-sample.pdf"), bytes);
  console.log(`wrote viewer-link-targets-sample.pdf (${bytes.length} B)`);
}

await navigationSample();
await layersSample();
await outlineSample();
await nestedLayersSample();
await lockedLayersSample();
await portfolioSample();
await pageShapesSample();
await linkTargetsSample();
