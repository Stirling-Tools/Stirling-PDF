import process from "node:process";
// One-off script: generate `space-padded-sample.pdf`, a column of amounts
// right-aligned the way report generators (Excel, payroll exports) do it: each
// amount is one text object drawn from the column's left edge after a row of
// spaces, so the padding is the only record of the alignment. Each row has a
// label to its left, as a statement's does, and the column's left-aligned header
// is there for contrast.
//
// `space-padded-kerned-sample.pdf` draws the same kind of column the way payslip
// exports do: every character, padding included, is its own TJ string with a
// small kern after it. PDFium's text page drops that padding, so only the
// object's box still records where the padding starts.
//
// Run with: node generate-space-padded-sample.mjs [--kerned]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  rgb,
} from "@cantoo/pdf-lib";

const __dirname = dirname(fileURLToPath(import.meta.url));

const COLUMN_LEFT = 120;
const COLUMN_WIDTH_CHARS = 30;
const KERNED_RIGHT = 300;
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

async function makeKerned() {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 200]);
  const key = page.node.newFontDictionaryKey("Helv");
  page.node.setFontDictionary(key, helv.ref);
  // Each character its own string, kerned by 16-20 thousandths, as the export does.
  const kern = (i) => 16 + (i % 5);
  const kerned = (text) =>
    [...text].map((c, i) => `(${c})${kern(i)}`).join(" ");
  // Where to start a padded amount so its last digit ends on KERNED_RIGHT.
  const startFor = (padded) =>
    KERNED_RIGHT -
    helv.widthOfTextAtSize(padded.trimEnd(), 8) +
    [...padded.trimEnd()].reduce((sum, _c, i) => sum + kern(i), 0) * 0.008;
  const lines = [`BT ${key} 8 Tf ${COLUMN_LEFT} 160 Td (YTD Amount) Tj ET`];
  let y = 140;
  for (const [label, amount] of ROWS) {
    lines.push(`BT ${key} 8 Tf 20 ${y} Td (${label}) Tj ET`);
    const padded = `${" ".repeat(COLUMN_WIDTH_CHARS + 12 - amount.length)}${amount} `;
    // The current-month column, padded the same way, ends past where the
    // YTD column's padding starts, as the export lays them out.
    const current = `${" ".repeat(COLUMN_WIDTH_CHARS - amount.length)}${amount} `;
    lines.push(
      `BT ${key} 8 Tf ${startFor(current) - 80} ${y} Td [${kerned(current)}] TJ ET`,
    );
    lines.push(
      `BT ${key} 8 Tf ${startFor(padded).toFixed(3)} ${y} Td [${kerned(padded)}] TJ ET`,
    );
    y -= 14;
  }
  const body = new TextEncoder().encode(`${lines.join("\n")}\n`);
  page.node.set(
    PDFName.of("Contents"),
    doc.context.register(
      PDFRawStream.of(doc.context.obj({ Length: body.length }), body),
    ),
  );
  const bytes = await doc.save({ useObjectStreams: false });
  const out = join(__dirname, "space-padded-kerned-sample.pdf");
  writeFileSync(out, bytes);
  console.log(`wrote ${out} (${bytes.length} bytes)`);
}

(process.argv.includes("--kerned") ? makeKerned() : main()).catch((err) => {
  console.error(err);
  process.exit(1);
});
