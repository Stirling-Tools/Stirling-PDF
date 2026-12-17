// Small test PDFs built with pdf-lib at test time. Shared by the tests and make-fixtures.
import { deflateSync } from 'node:zlib';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFString,
  StandardFonts,
  TextRenderingMode,
  degrees,
  rgb,
  setTextRenderingMode,
} from 'pdf-lib';

const LETTER = [612, 792];
const SENTENCES = [
  'Document parsing turns a page of glyphs into structure that software can use.',
  'The fast tier reads the text layer directly and never renders the page.',
  'Rules decide reading order, paragraphs, headings, lists and tables.',
  'When the rules are unsure the router can send a page to a model instead.',
  'Most office documents have a clean text layer, so the rules are usually enough.',
  'Scanned pages and garbled fonts are the main reasons to fall back to OCR.',
  'Each block keeps a box so a viewer can draw it over the original page.',
  'Confidence is a simple score that helps the router choose the next step.',
];

function wrap(text, font, size, width) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function prose(seed, count) {
  return Array.from({ length: count }, (_, i) => SENTENCES[(seed + i) % SENTENCES.length]).join(' ');
}

/** Writes wrapped paragraphs downward from y and returns the next y. */
function paragraph(page, text, { x, y, width, font, size = 10, leading = 13 }) {
  for (const line of wrap(text, font, size, width)) {
    page.drawText(line, { x, y, size, font });
    y -= leading;
  }
  return y - leading * 0.6;
}

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A small RGB gradient PNG, built by hand so no image files are needed. */
export function makePng(width, height) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      raw[row + 1 + x * 3] = Math.round((x / width) * 255);
      raw[row + 2 + x * 3] = Math.round((y / height) * 255);
      raw[row + 3 + x * 3] = ((x >> 3) + (y >> 3)) % 2 ? 200 : 90;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

async function fonts(doc) {
  return {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
}

export async function twoColumn() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const total = 3;
  for (let p = 1; p <= total; p++) {
    const page = doc.addPage(LETTER);
    page.drawText('Acme Quarterly Review', { x: 50, y: 760, size: 9, font: regular });
    page.drawText(`Page ${p} of ${total}`, { x: 280, y: 30, size: 9, font: regular });
    let top = 700;
    if (p === 1) {
      page.drawText('Two Column Layout Study', { x: 50, y: 712, size: 22, font: bold });
      top = 670;
    }
    for (const [ci, x] of [50, 322].entries()) {
      let y = top;
      page.drawText(`Section ${p}.${ci + 1}`, { x, y, size: 13, font: bold });
      y -= 20;
      if (p === 1 && ci === 0) {
        // Hand-made hyphen break to exercise hyphen repair across lines.
        for (const line of ['The parser joins words that were split at the', 'end of a line, such as inter-', 'national, back into one word.']) {
          page.drawText(line, { x, y, size: 10, font: regular });
          y -= 13;
        }
        y -= 8;
      }
      for (let k = 0; k < 4 && y > 120; k++) y = paragraph(page, prose(p * 3 + ci * 2 + k, 4), { x, y, width: 240, font: regular });
    }
  }
  const ctx = doc.context;
  doc.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: [0, { S: 'r' }, 1, { S: 'D', St: 1 }] }));
  doc.setTitle('Two Column Layout Study');
  return doc.save();
}

export async function threeColumn() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  page.drawText('Three Column News Page', { x: 50, y: 740, size: 20, font: bold });
  // Narrow prose columns that line up row by row, like a newspaper; they must not become a table.
  for (const [ci, x] of [50, 196, 342].entries()) {
    let y = 700;
    for (let k = 0; k < 3 && y > 120; k++) y = paragraph(page, prose(20 + ci * 3 + k, 5), { x, y, width: 120, font: regular });
  }
  doc.setTitle('Three Column News Page');
  return doc.save();
}

export async function ruledTable() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  page.drawText('Quarterly Sales', { x: 60, y: 720, size: 16, font: bold });
  paragraph(page, 'The table below lists sales by region for the last quarter.', { x: 60, y: 696, width: 480, font: regular });
  const xs = [60, 200, 320, 440, 552];
  const rows = [
    ['Region', 'Q1', 'Q2', 'Q3'],
    ['North', '1,200', '1,350', '1,410'],
    ['South', '980', '1,020', '1,100'],
    ['East', '1,500', '1,480', '1,620'],
  ];
  const top = 660;
  const h = 24;
  page.drawRectangle({ x: xs[0], y: top - h, width: xs[4] - xs[0], height: h, color: rgb(0.85, 0.85, 0.85) });
  rows.forEach((row, r) => {
    row.forEach((text, c) => {
      page.drawText(text, { x: xs[c] + 6, y: top - (r + 1) * h + 8, size: 10, font: r === 0 ? bold : regular });
    });
  });
  for (let r = 0; r <= rows.length; r++) page.drawLine({ start: { x: xs[0], y: top - r * h }, end: { x: xs[4], y: top - r * h }, thickness: 0.8 });
  for (const x of xs) page.drawLine({ start: { x, y: top }, end: { x, y: top - rows.length * h }, thickness: 0.8 });
  page.drawText('Table 1: Sales by region in thousands', { x: 60, y: top - rows.length * h - 18, size: 9, font: regular });
  paragraph(page, prose(1, 3), { x: 60, y: top - rows.length * h - 50, width: 480, font: regular });
  return doc.save();
}

export async function borderlessTable() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  page.drawText('Order Summary', { x: 60, y: 720, size: 16, font: bold });
  paragraph(page, 'Items shipped in this order are listed below without any ruling lines.', { x: 60, y: 696, width: 480, font: regular });
  const cols = [60, 250, 350, 460];
  const rows = [
    ['Item', 'Qty', 'Unit price', 'Total'],
    ['Paper A4', '10', '4.50', '45.00'],
    ['Toner cartridge', '2', '61.00', '122.00'],
    ['Stapler', '1', '12.99', '12.99'],
    ['Envelopes', '5', '3.20', '16.00'],
  ];
  rows.forEach((row, r) => {
    row.forEach((text, c) => page.drawText(text, { x: cols[c], y: 650 - r * 18, size: 10, font: r === 0 ? bold : regular }));
  });
  paragraph(page, prose(2, 3), { x: 60, y: 540, width: 480, font: regular });
  return doc.save();
}

export async function headingsList() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  let y = 730;
  page.drawText('Parser Feature Guide', { x: 60, y, size: 24, font: bold });
  y -= 40;
  page.drawText('1. Introduction', { x: 60, y, size: 16, font: bold });
  y = paragraph(page, prose(0, 3), { x: 60, y: y - 22, width: 480, font: regular });
  page.drawText('1.1 Background', { x: 60, y, size: 13, font: bold });
  y = paragraph(page, prose(3, 2), { x: 60, y: y - 20, width: 480, font: regular });
  for (const item of ['First bullet point about speed.', 'Second bullet point that is long enough to wrap onto a second line so the continuation stays in the same item.', 'Third bullet point.']) {
    const lines = wrap(item, regular, 10, 440);
    page.drawText('\u2022', { x: 70, y, size: 10, font: regular });
    lines.forEach((l, i) => page.drawText(l, { x: 82, y: y - i * 13, size: 10, font: regular }));
    y -= lines.length * 13 + 4;
  }
  y -= 6;
  for (const [i, item] of ['Open the PDF.', 'Read the text layer.', 'Write the JSON.'].entries()) {
    page.drawText(`${i + 1}. ${item}`, { x: 70, y, size: 10, font: regular });
    y -= 17;
  }
  y -= 10;
  for (const kv of ['Invoice No: INV-2041', 'Date: 12 March 2026', 'Customer: Example Ltd']) {
    page.drawText(kv, { x: 60, y, size: 10, font: regular });
    y -= 17;
  }
  const png = await doc.embedPng(makePng(240, 160));
  page.drawImage(png, { x: 60, y: y - 170, width: 240, height: 160 });
  page.drawText('Figure 1: Generated gradient', { x: 60, y: y - 186, size: 9, font: regular });
  page.drawText('1 This is a footnote about the data sources.', { x: 60, y: 80, size: 7, font: regular });

  const ctx = doc.context;
  const outlineRef = ctx.nextRef();
  const introRef = ctx.nextRef();
  const backRef = ctx.nextRef();
  const dest = () => ctx.obj([page.ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]);
  ctx.assign(backRef, ctx.obj({ Title: PDFHexString.fromText('1.1 Background'), Parent: introRef, Dest: dest() }));
  ctx.assign(introRef, ctx.obj({ Title: PDFHexString.fromText('1. Introduction'), Parent: outlineRef, Dest: dest(), First: backRef, Last: backRef, Count: 1 }));
  ctx.assign(outlineRef, ctx.obj({ Type: 'Outlines', First: introRef, Last: introRef, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), outlineRef);
  doc.catalog.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));
  const link = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 725, 300, 755], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/docs') } }),
  );
  page.node.addAnnot(link);
  doc.setTitle('Parser Feature Guide');
  doc.setAuthor('Stirling POC');
  doc.setSubject('Fixture');
  return doc.save();
}

export async function form() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  const f = doc.getForm();
  page.drawText('Application Form', { x: 60, y: 720, size: 16, font: bold });
  page.drawText('Full name', { x: 60, y: 676, size: 10, font: regular });
  const name = f.createTextField('full_name');
  name.setText('Jane Doe');
  name.addToPage(page, { x: 160, y: 670, width: 200, height: 20 });
  page.drawText('I agree to the terms', { x: 60, y: 636, size: 10, font: regular });
  const agree = f.createCheckBox('agree');
  agree.addToPage(page, { x: 200, y: 632, width: 14, height: 14 });
  agree.check();
  page.drawText('Country', { x: 60, y: 596, size: 10, font: regular });
  const country = f.createDropdown('country');
  country.addOptions(['UK', 'France', 'Germany']);
  country.select('UK');
  country.addToPage(page, { x: 160, y: 590, width: 120, height: 20 });
  page.drawText('Signature', { x: 60, y: 540, size: 10, font: regular });
  const ctx = doc.context;
  const sig = ctx.register(
    ctx.obj({ FT: 'Sig', T: PDFString.of('approver_signature'), Type: 'Annot', Subtype: 'Widget', Rect: [160, 530, 360, 560], F: 4, P: page.ref }),
  );
  page.node.addAnnot(sig);
  f.acroForm.addField(sig);
  await doc.attach(new TextEncoder().encode('notes for the reviewer'), 'notes.txt', { mimeType: 'text/plain', description: 'Reviewer notes' });
  return doc.save();
}

export async function labelValue() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const page = doc.addPage(LETTER);
  page.drawText('Expense Claim', { x: 60, y: 730, size: 18, font: bold });
  page.drawText('Invoice No: EC-7 Date: 3 April 2026', { x: 60, y: 700, size: 10, font: regular });
  const rows = [
    ['Employee Name', 'Michael Tran'],
    ['ID', 'EMP-1047'],
    ['Department', 'Client Services'],
    ['Manager Approver', 'Laura Simmons'],
    ['Cost Centre', 'CS-200'],
    ['Project', 'Atlantic Energy rollout'],
    ['Period', 'January 2026'],
    ['Currency', 'USD'],
  ];
  rows.forEach(([k, v], i) => {
    page.drawText(k, { x: 60, y: 670 - i * 18, size: 10, font: bold });
    page.drawText(v, { x: 230, y: 670 - i * 18, size: 10, font: regular });
  });
  // Row-ruled table: shaded header with cell borders, then only a rule under each row.
  const xs = [60, 160, 420, 552];
  const top = 500;
  const head = 22;
  for (let c = 0; c < 3; c++) {
    page.drawRectangle({ x: xs[c], y: top - head, width: xs[c + 1] - xs[c], height: head, color: rgb(0.12, 0.23, 0.37), borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
  }
  ['Date', 'Description', 'Amount'].forEach((t, c) => page.drawText(t, { x: xs[c] + 6, y: top - 15, size: 10, font: bold, color: rgb(1, 1, 1) }));
  const body = [
    ['5 Jan 2026', ['Flight to Boston'], '$325.40'],
    ['6 Jan 2026', ['Hotel, three nights at the', 'Harborview Hotel'], '$822.75'],
    ['7 Jan 2026', ['Taxi from airport'], '$48.00'],
    ['8 Jan 2026', ['Client dinner'], '$186.20'],
  ];
  let y = top - head;
  for (const [date, desc, amount] of body) {
    const h = 12 + desc.length * 12;
    page.drawText(date, { x: xs[0] + 6, y: y - 14, size: 10, font: regular });
    desc.forEach((l, i) => page.drawText(l, { x: xs[1] + 6, y: y - 14 - i * 12, size: 10, font: regular }));
    page.drawText(amount, { x: xs[2] + 6, y: y - 14, size: 10, font: regular });
    y -= h;
    page.drawLine({ start: { x: xs[0], y }, end: { x: xs[3], y }, thickness: 0.6 });
  }
  paragraph(page, 'All receipts are attached to this claim and comply with the travel policy.', { x: 60, y: y - 24, width: 480, font: regular });
  return doc.save();
}

export async function hiddenText() {
  const doc = await PDFDocument.create();
  const { regular } = await fonts(doc);
  const page = doc.addPage(LETTER);
  paragraph(page, 'This page has normal visible text followed by several kinds of hidden text.', { x: 60, y: 720, width: 480, font: regular });
  page.drawText('white text nobody can see', { x: 60, y: 600, size: 10, font: regular, color: rgb(1, 1, 1) });
  page.drawText('tiny text', { x: 60, y: 560, size: 0.5, font: regular });
  page.drawText('text placed off the page', { x: -400, y: 500, size: 10, font: regular });
  const logo = await doc.embedPng(makePng(60, 30));
  page.drawImage(logo, { x: 400, y: 650, width: 120, height: 60 });
  page.drawText('LOGO', { x: 430, y: 675, size: 12, font: regular, color: rgb(1, 1, 1) });
  page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  page.drawText('invisible render mode text', { x: 60, y: 520, size: 10, font: regular });
  return doc.save();
}

export async function imageOnly() {
  const doc = await PDFDocument.create();
  const page = doc.addPage(LETTER);
  const png = await doc.embedPng(makePng(306, 396));
  page.drawImage(png, { x: 0, y: 0, width: 612, height: 792 });
  return doc.save();
}

export async function geometry() {
  const doc = await PDFDocument.create();
  const { regular, bold } = await fonts(doc);
  const rotated = doc.addPage(LETTER);
  rotated.setRotation(degrees(90));
  // Drawn turned 90 degrees so it reads upright once the page rotation is applied.
  rotated.drawText('Rotated page heading', { x: 100, y: 100, size: 18, font: bold, rotate: degrees(90) });
  rotated.drawText('Body text on a rotated page reads left to right in the view.', { x: 130, y: 100, size: 10, font: regular, rotate: degrees(90) });
  const cropped = doc.addPage(LETTER);
  cropped.setCropBox(100, 100, 400, 500);
  cropped.drawText('Cropped page heading', { x: 150, y: 550, size: 18, font: bold });
  cropped.drawText('Text outside the crop box is not part of the view.', { x: 10, y: 20, size: 10, font: regular });
  cropped.drawText('Body text inside the crop box.', { x: 150, y: 520, size: 10, font: regular });
  return doc.save();
}

export const FIXTURES = { twoColumn, threeColumn, ruledTable, borderlessTable, headingsList, labelValue, form, hiddenText, imageOnly, geometry };

export async function buildFixtures() {
  const out = {};
  for (const [name, fn] of Object.entries(FIXTURES)) out[name] = await fn();
  return out;
}
