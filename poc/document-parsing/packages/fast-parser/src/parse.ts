// Fast tier: rules over the PDF text layer and drawing operators, no models.
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js';
import { classifyBands, type BandType } from './bands.js';
import { checkPage, garbledRatio, imageCoverage } from './check.js';
import { collectFacts, isTagged } from './facts.js';
import type { Rect } from './geometry.js';
import { toBox } from './geometry.js';
import { assignPaths, bodySize, classifyHeadings } from './headings.js';
import { layoutPage, type PageLayout } from './layout.js';
import type { Line, TableGeom } from './model.js';
import { xyCut } from './order.js';
import { scanAll } from './page.js';
import { groupParagraphs, makePara, type FlowItem, type Para } from './paragraphs.js';
import { keyValuePairs } from './keyvalue.js';
import { CAPTION, FOOTNOTE } from './patterns.js';
import { detectRuntime, openPdf } from './pdfjs.js';
import type { Block, Cell, Facts, Field, Page, PageCheck, StirlingDocument } from './types.js';

export interface ParseOptions {
  onPage?: (page: number, total: number) => void;
  fileName?: string;
}

const ENGINE = 'fast';

function tablePara(page: number, t: TableGeom): Para {
  const rows: string[][] = Array.from({ length: t.rows }, () => []);
  for (const c of t.cells) rows[c.row][c.col] = c.text;
  return {
    page,
    type: 'table',
    lines: [],
    rect: t.rect,
    text: rows.map((r) => Array.from(r, (v) => v ?? '').join(' | ')).join('\n'),
    size: 0,
    bold: false,
    confidence: t.ruled ? 0.85 : 0.6,
    table: t,
  };
}

function simplePara(page: number, type: Para['type'], rect: Rect, text: string, confidence: number): Para {
  return { page, type, lines: [], rect, text, size: 0, bold: false, confidence };
}

function fieldParas(layout: PageLayout, facts: Facts): Para[] {
  const { width, height, page } = layout.scan;
  return facts.formFields
    .filter((f) => f.page === page && f.box)
    .map((f) => {
      const b = f.box!;
      const rect = { x0: b.left * width, y0: b.top * height, x1: (b.left + b.width) * width, y1: (b.top + b.height) * height };
      const type = f.type === 'checkbox' || f.type === 'radio' ? 'checkbox' : f.type === 'signature' ? 'signature' : 'form_field';
      const value = Array.isArray(f.value) ? f.value.join(', ') : f.value === null ? '' : String(f.value);
      const para = simplePara(page, type, rect, `${f.name}: ${value}`.trim(), 0.95);
      para.fields = [{ name: f.name, value }];
      return para;
    });
}

/** Caption, footnote, key/value and rotated text, decided per paragraph. */
function classifyPara(p: Para, body: number, pageHeight: number): void {
  if (p.type !== 'paragraph' && p.type !== 'list_item') return;
  if (p.lines.some((l) => !l.upright)) {
    p.type = 'other';
    p.confidence = 0.5;
  } else if (CAPTION.test(p.text) && p.lines.length <= 3) {
    p.type = 'caption';
    p.confidence = 0.85;
  } else if (p.rect.y0 > 0.7 * pageHeight && p.size <= 0.85 * body && FOOTNOTE.test(p.text)) {
    p.type = 'footnote';
    p.confidence = 0.6;
  } else if (p.type === 'paragraph' && p.lines.length === 1) {
    const pairs = keyValuePairs(p.lines[0]);
    if (pairs.length) {
      p.type = 'key_value';
      p.confidence = 0.75;
      p.fields = pairs.map((kv) => ({ name: kv.key, value: kv.value }));
    } else {
      p.confidence = 0.8;
    }
  }
}

interface PagePlan {
  layout: PageLayout;
  top: Para[];
  body: Para[];
  bottom: Para[];
}

function planPage(layout: PageLayout, bands: Map<Line, BandType>, facts: Facts, body: number): PagePlan {
  const { page, height } = layout.scan;
  const top: Para[] = [];
  const bottom: Para[] = [];
  const flow: FlowItem[] = [];
  for (const line of layout.lines) {
    const band = bands.get(line);
    if (!band) {
      flow.push({ rect: line.rect, line });
      continue;
    }
    const para = makePara(page, [line]);
    para.type = band;
    para.confidence = band === 'page_number' ? 0.9 : 0.85;
    (line.rect.y0 < height / 2 ? top : bottom).push(para);
  }
  for (const t of layout.tables) flow.push({ rect: t.rect, para: tablePara(page, t) });
  for (const f of layout.figures) flow.push({ rect: f, para: simplePara(page, 'figure', f, '', 0.9) });
  for (const p of fieldParas(layout, facts)) flow.push({ rect: p.rect, para: p });
  const ordered = xyCut(flow, layout.gutters, Math.max(6, 0.6 * body));
  const paras = groupParagraphs(page, ordered);
  for (const p of paras) classifyPara(p, body, height);
  const byY = (a: Para, b: Para) => a.rect.y0 - b.rect.y0 || a.rect.x0 - b.rect.x0;
  return { layout, top: top.sort(byY), body: paras, bottom: bottom.sort(byY) };
}

function toCells(t: TableGeom, width: number, height: number): Cell[] {
  return t.cells.map((c) => {
    const cell: Cell = { row: c.row, col: c.col, text: c.text, box: toBox(c.rect, width, height) };
    if (c.rowSpan > 1) cell.rowSpan = c.rowSpan;
    if (c.colSpan > 1) cell.colSpan = c.colSpan;
    if (c.header) cell.header = true;
    return cell;
  });
}

function route(check: PageCheck, tables: number): string {
  if (!check.hasText) return check.imageCoverage > 0.3 ? 'fast: no text layer, page is an image (needs OCR)' : 'fast: no text layer';
  if (check.garbledRatio > 0.2) return `fast: text layer garbled (${Math.round(check.garbledRatio * 100)}%), needs OCR`;
  if (check.likelyScan) return 'fast: scanned page with an existing OCR text layer';
  const notes = ['fast: text layer ok'];
  if (check.columns > 1) notes.push(`${check.columns} columns`);
  if (tables) notes.push(`${tables} table${tables > 1 ? 's' : ''} by rules`);
  if (check.likelyForm) notes.push('form');
  return notes.join(', ');
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export async function parseDocument(doc: PDFDocumentProxy, opts: ParseOptions = {}): Promise<{ doc: StirlingDocument; checks: PageCheck[] }> {
  const started = performance.now();
  const scans = await scanAll(doc, opts.onPage);
  const layouts = scans.map(layoutPage);
  const facts = await collectFacts(doc, scans);
  const checks = layouts.map((l) => checkPage(l, facts.tagged));
  const body = bodySize(layouts.flatMap((l) => l.lines.filter((x) => x.upright)));
  const bands = classifyBands(layouts.map((l) => ({ height: l.scan.height, lines: l.lines })));
  const plans = layouts.map((l) => planPage(l, bands, facts, body));
  const bodyParas = plans.flatMap((p) => p.body);
  classifyHeadings(bodyParas, body, scans.map((s) => s.height), facts.outline);
  const paths = assignPaths(bodyParas);

  const blocks: Block[] = [];
  const pages: Page[] = [];
  const fields: Record<string, Field> = {};
  let order = 0;
  for (const plan of plans) {
    const { scan } = plan.layout;
    const garbled = garbledRatio(plan.layout);
    const confidences: number[] = [];
    let n = 0;
    for (const p of [...plan.top, ...plan.body, ...plan.bottom]) {
      const id = `p${scan.page}-b${++n}`;
      const confidence = r2(p.confidence * (1 - garbled));
      confidences.push(confidence);
      const block: Block = { id, type: p.type, page: scan.page, order: order++, text: p.text, box: toBox(p.rect, scan.width, scan.height), confidence, engine: ENGINE, boxSource: 'engine' };
      if (p.level !== undefined && p.type === 'heading') block.level = p.level;
      const path = paths.get(p);
      if (path?.length) block.path = path;
      if (p.table) block.cells = toCells(p.table, scan.width, scan.height);
      blocks.push(block);
      for (const f of (p.fields ?? []).filter((x) => x.value !== '')) {
        const name = fields[f.name] ? `${f.name} (${id})` : f.name;
        fields[name] = { value: f.value, confidence: p.type === 'key_value' ? 0.6 : 0.95, citations: [{ block: id, page: scan.page }] };
      }
    }
    const check = checks[scan.page - 1];
    const mean = confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : 0.1;
    pages.push({
      page: scan.page,
      width: r2(scan.width),
      height: r2(scan.height),
      rotation: scan.rotation,
      engine: ENGINE,
      textLayer: scan.chars > 0 ? 'native' : 'none',
      confidence: r2(check.hasText ? mean : Math.min(mean, 0.1)),
      route: route(check, plan.layout.tables.length),
      ms: Math.round(scan.ms),
    });
  }

  const notes = [`body font ${body}pt`, `${blocks.length} blocks over ${scans.length} pages`];
  if (facts.hiddenText.length) notes.push(`${facts.hiddenText.length} hidden text warning(s)`);
  const result: StirlingDocument = {
    schema: 'stirling.document',
    version: '1.0',
    source: { ...(opts.fileName ? { file: opts.fileName } : {}), pageCount: scans.length },
    pages,
    blocks,
    facts,
    fields,
    extra: { fast: { bodySize: body, pageChecks: checks, gutters: layouts.map((l) => l.gutters), imageCoverage: layouts.map(imageCoverage) } },
    run: { mode: 'fast', runtime: detectRuntime(), engines: [ENGINE], totalMs: Math.round(performance.now() - started), notes },
  };
  return { doc: result, checks };
}

export async function parsePdf(data: Uint8Array, opts: ParseOptions = {}): Promise<StirlingDocument> {
  const started = performance.now();
  const { doc: pdf, close } = await openPdf(data);
  try {
    const { doc } = await parseDocument(pdf, opts);
    doc.run!.totalMs = Math.round(performance.now() - started);
    return doc;
  } finally {
    await close();
  }
}

export async function pageCheck(data: Uint8Array): Promise<PageCheck[]> {
  const { doc: pdf, close } = await openPdf(data);
  try {
    const tagged = await isTagged(pdf);
    const scans = await scanAll(pdf);
    return scans.map((s) => checkPage(layoutPage(s), tagged));
  } finally {
    await close();
  }
}

export async function readFacts(data: Uint8Array): Promise<Facts> {
  const { doc: pdf, close } = await openPdf(data);
  try {
    return await collectFacts(pdf, await scanAll(pdf));
  } finally {
    await close();
  }
}
