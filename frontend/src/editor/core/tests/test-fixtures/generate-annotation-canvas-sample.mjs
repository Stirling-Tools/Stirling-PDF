// One-off script: generate `annotation-canvas-sample.pdf`, one A4 page for
// drawing annotations on. Five lines of large text sit at fixed baselines in
// the top third, for the text markup tools; the rest of the page is blank, so
// a drawn shape lands on white and its position on the page is known exactly.
//
// Run with: node generate-annotation-canvas-sample.mjs
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Kept in step with TEXT_LEFT, FONT_SIZE and baseline() in
// stubbed/viewer-annotation-roundtrip.spec.ts.
const LINES = [
  "Highlight this line of text",
  "Underline this line of text",
  "Strike out this line of text",
  "Squiggle under this line of text",
  "Comment on this line of text",
];
const FIRST_BASELINE = 780;
const LINE_GAP = 50;
const FONT_SIZE = 24;

async function main() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  LINES.forEach((text, index) => {
    page.drawText(text, {
      x: 60,
      y: FIRST_BASELINE - index * LINE_GAP,
      size: FONT_SIZE,
      font,
    });
  });
  const bytes = await doc.save();
  writeFileSync(join(__dirname, "annotation-canvas-sample.pdf"), bytes);
  console.log(`wrote annotation-canvas-sample.pdf (${bytes.length} B)`);
}

await main();
