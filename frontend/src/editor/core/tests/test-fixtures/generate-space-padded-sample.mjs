import process from "node:process";
// One-off script: generate `space-padded-sample.pdf`, a column of amounts
// right-aligned the way report generators (Excel, payroll exports) do it: each
// amount is one text object drawn from the column's left edge after a row of
// spaces, so the padding is the only record of the alignment. Each row has a
// label to its left, as a statement's does, and the column's left-aligned header
// is there for contrast.
//
// Run with: node generate-space-padded-sample.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib";

const __dirname = dirname(fileURLToPath(import.meta.url));

const COLUMN_LEFT = 120;
const COLUMN_WIDTH_CHARS = 30;
const ROWS = [
  ["Base salary", "12,345,678"],
  ["Insurance", "804,321"],
  ["Tax", "3,141,592"],
];

async function main() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage([400, 200]);
  const size = 8;
  page.drawText("Current Amount", {
    x: COLUMN_LEFT,
    y: 160,
    size,
    font,
    color: rgb(0, 0, 0),
  });
  let y = 140;
  for (const [label, amount] of ROWS) {
    page.drawText(label, { x: 20, y, size, font, color: rgb(0, 0, 0) });
    const padded = `${" ".repeat(COLUMN_WIDTH_CHARS - amount.length)}${amount}`;
    page.drawText(padded, {
      x: COLUMN_LEFT,
      y,
      size,
      font,
      color: rgb(0, 0, 0),
    });
    y -= 14;
  }
  const bytes = await doc.save({ useObjectStreams: false });
  const out = join(__dirname, "space-padded-sample.pdf");
  writeFileSync(out, bytes);
  console.log(`wrote ${out} (${bytes.length} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
