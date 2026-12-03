// One-off script: generate the viewer's navigation fixtures.
//
// `viewer-navigation-sample.pdf`: six pages, each filled across its top half
// with its own colour so a spec can tell from screen pixels alone which page
// (or thumbnail) is showing, whatever engine drew it. It carries a nested
// outline and two embedded files.
//
// `layers-sample.pdf`: one page with a red box and a blue box, each drawn in
// its own optional content group, both visible by default.
//
// Run with: node generate-viewer-navigation-sample.mjs
import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  rgb,
} from "@cantoo/pdf-lib";
import { writeFileSync } from "node:fs";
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

  const pages = PAGE_COLOURS.map(([r, g, b], index) => {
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

await navigationSample();
await layersSample();
