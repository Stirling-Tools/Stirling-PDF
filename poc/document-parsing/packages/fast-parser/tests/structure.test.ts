import { beforeAll, describe, expect, it } from 'vitest';
import { pageCheck, validate, type StirlingDocument } from '../src/index.js';
import { fixtures, ofType, parseFixture, type FixtureName } from './helpers.js';

const NAMES: FixtureName[] = ['twoColumn', 'threeColumn', 'ruledTable', 'borderlessTable', 'headingsList', 'labelValue', 'form', 'hiddenText', 'imageOnly', 'geometry'];
const docs = {} as Record<FixtureName, StirlingDocument>;

beforeAll(async () => {
  for (const name of NAMES) docs[name] = await parseFixture(name);
});

describe('schema', () => {
  it.each(NAMES)('%s validates against the spec', (name) => {
    const result = validate(docs[name]);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('every block has a fast id, engine and box inside the page', () => {
    for (const doc of Object.values(docs)) {
      const orders = doc.blocks.map((b) => b.order);
      expect(new Set(orders).size).toBe(orders.length);
      for (const b of doc.blocks) {
        expect(b.id).toMatch(new RegExp(`^p${b.page}-b\\d+$`));
        expect(b.engine).toBe('fast');
        expect(b.boxSource).toBe('engine');
        expect(b.box!.left + b.box!.width).toBeLessThanOrEqual(1.0001);
        expect(b.box!.top + b.box!.height).toBeLessThanOrEqual(1.0001);
      }
      expect(doc.run).toMatchObject({ mode: 'fast', runtime: 'node', engines: ['fast'] });
      for (const p of doc.pages) expect(p.engine).toBe('fast');
    }
  });

  it('rejects documents that break the contract', () => {
    const bad = { ...docs.ruledTable, blocks: [{ ...docs.ruledTable.blocks[0], bogus: 1 }] };
    expect(validate(bad).valid).toBe(false);
    expect(validate({ schema: 'nope' }).valid).toBe(false);
  });
});

describe('two-column layout', () => {
  it('finds two columns and reads the left column first', async () => {
    const doc = docs.twoColumn;
    const checks = await pageCheck((await fixtures()).twoColumn);
    expect(checks.map((c) => c.columns)).toEqual([2, 2, 2]);
    const body = doc.blocks.filter((b) => b.page === 1 && (b.type === 'paragraph' || b.type === 'heading'));
    const left = body.filter((b) => b.box!.left < 0.4);
    const right = body.filter((b) => b.box!.left > 0.45);
    expect(left.length).toBeGreaterThan(2);
    expect(right.length).toBeGreaterThan(2);
    expect(Math.max(...left.map((b) => b.order))).toBeLessThan(Math.min(...right.map((b) => b.order)));
  });

  it('has a title, column headings and repaired hyphenation', () => {
    const doc = docs.twoColumn;
    expect(ofType(doc, 'title').map((b) => b.text)).toEqual(['Two Column Layout Study']);
    expect(ofType(doc, 'heading').map((b) => b.text)).toContain('Section 1.2');
    expect(doc.blocks.some((b) => b.text.includes('such as international, back'))).toBe(true);
  });

  it('marks repeated headers and page numbers as furniture', () => {
    const doc = docs.twoColumn;
    expect(ofType(doc, 'page_header')).toHaveLength(3);
    expect(ofType(doc, 'page_number').map((b) => b.text)).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']);
    expect(doc.blocks.filter((b) => b.page === 2)[0].type).toBe('page_header');
    expect(doc.facts!.pageLabels).toEqual(['i', '1', '2']);
  });
});

describe('tables', () => {
  it('builds a ruled table grid with a shaded bold header', () => {
    const [table] = ofType(docs.ruledTable, 'table');
    expect(table.cells).toHaveLength(16);
    expect(table.cells!.filter((c) => c.header).map((c) => c.text)).toEqual(['Region', 'Q1', 'Q2', 'Q3']);
    expect(table.cells!.find((c) => c.row === 1 && c.col === 0)!.text).toBe('North');
    expect(table.cells!.find((c) => c.row === 3 && c.col === 3)!.text).toBe('1,620');
    expect(table.confidence).toBeGreaterThan(0.8);
    expect(ofType(docs.ruledTable, 'caption')[0].text).toMatch(/^Table 1/);
    const paragraphs = ofType(docs.ruledTable, 'paragraph').map((b) => b.text).join(' ');
    expect(paragraphs).not.toContain('North');
  });

  it('keeps three side-by-side prose columns as paragraphs in column order', () => {
    const doc = docs.threeColumn;
    expect(ofType(doc, 'table')).toHaveLength(0);
    const paras = ofType(doc, 'paragraph');
    const firstOf = (x: number) => paras.findIndex((b) => Math.abs(b.box!.left - x / 612) < 0.02);
    expect(firstOf(50)).toBeGreaterThanOrEqual(0);
    expect(firstOf(50)).toBeLessThan(firstOf(196));
    expect(firstOf(196)).toBeLessThan(firstOf(342));
  });

  it('builds a borderless table from aligned columns with lower confidence', () => {
    const [table] = ofType(docs.borderlessTable, 'table');
    expect(Math.max(...table.cells!.map((c) => c.row)) + 1).toBe(5);
    expect(Math.max(...table.cells!.map((c) => c.col)) + 1).toBe(4);
    expect(table.cells!.find((c) => c.row === 2 && c.col === 0)!.text).toBe('Toner cartridge');
    expect(table.cells!.find((c) => c.row === 0 && c.col === 2)).toMatchObject({ text: 'Unit price', header: true });
    expect(table.confidence).toBeLessThan(0.7);
  });

  it('flags tables and rules in the page check', async () => {
    const [check] = await pageCheck((await fixtures()).ruledTable);
    expect(check.likelyTable).toBe(true);
    expect(check.ruledLines).toBeGreaterThanOrEqual(10);
    expect(check.likelyForm).toBe(false);
  });
});

describe('label/value pages', () => {
  it('keeps bold labels with their values instead of splitting columns', async () => {
    const doc = docs.labelValue;
    const [check] = await pageCheck((await fixtures()).labelValue);
    expect(check.columns).toBe(1);
    expect(doc.fields!['Employee Name']).toMatchObject({ value: 'Michael Tran', confidence: 0.6 });
    expect(doc.fields!['Manager Approver'].value).toBe('Laura Simmons');
    expect(ofType(doc, 'heading').map((b) => b.text)).not.toContain('Department');
  });

  it('splits several key/value pairs on one line', () => {
    const doc = docs.labelValue;
    expect(doc.fields!['Invoice No'].value).toBe('EC-7');
    expect(doc.fields!['Date'].value).toBe('3 April 2026');
    expect(doc.fields!['Invoice No'].citations[0].block).toBe(doc.fields!['Date'].citations[0].block);
  });

  it('builds a table ruled only between rows, columns from the header borders', () => {
    const [table] = ofType(docs.labelValue, 'table');
    expect(table.confidence).toBeGreaterThan(0.8);
    expect(Math.max(...table.cells!.map((c) => c.row)) + 1).toBe(5);
    expect(Math.max(...table.cells!.map((c) => c.col)) + 1).toBe(3);
    expect(table.cells!.filter((c) => c.header).map((c) => c.text)).toEqual(['Date', 'Description', 'Amount']);
    expect(table.cells!.find((c) => c.row === 2 && c.col === 1)!.text).toBe('Hotel, three nights at the Harborview Hotel');
    expect(table.cells!.find((c) => c.row === 4 && c.col === 2)!.text).toBe('$186.20');
  });
});

describe('headings, lists, key values and furniture', () => {
  it('ranks headings by size and confirms them with the outline', () => {
    const doc = docs.headingsList;
    expect(ofType(doc, 'title')[0].text).toBe('Parser Feature Guide');
    const headings = ofType(doc, 'heading').map((b) => [b.text, b.level, b.confidence]);
    expect(headings).toEqual([
      ['1. Introduction', 1, 0.95],
      ['1.1 Background', 2, 0.95],
    ]);
    const under = doc.blocks.find((b) => b.type === 'paragraph' && b.order > doc.blocks.find((h) => h.text === '1.1 Background')!.order);
    expect(under!.path).toEqual(['Parser Feature Guide', '1. Introduction', '1.1 Background']);
  });

  it('splits bullets and numbered steps into list items, keeping wrapped lines', () => {
    const items = ofType(docs.headingsList, 'list_item').map((b) => b.text);
    expect(items).toHaveLength(6);
    expect(items[1]).toMatch(/^\u2022 Second bullet .* same item\.$/);
    expect(items[3]).toBe('1. Open the PDF.');
  });

  it('reads key/value lines into fields with citations', () => {
    const doc = docs.headingsList;
    expect(ofType(doc, 'key_value')).toHaveLength(3);
    const field = doc.fields!['Invoice No'];
    expect(field.value).toBe('INV-2041');
    expect(field.confidence).toBe(0.6);
    const cited = doc.blocks.find((b) => b.id === field.citations[0].block)!;
    expect(cited.type).toBe('key_value');
  });

  it('finds the figure, its caption and the footnote', () => {
    const doc = docs.headingsList;
    const [figure] = ofType(doc, 'figure');
    expect(figure.box!.width * figure.box!.height).toBeGreaterThan(0.05);
    const caption = ofType(doc, 'caption')[0];
    expect(caption.text).toBe('Figure 1: Generated gradient');
    expect(caption.order).toBe(figure.order + 1);
    expect(ofType(doc, 'footnote')[0].text).toMatch(/^1 This is a footnote/);
  });
});

describe('scans and geometry', () => {
  it('routes an image-only page to OCR', async () => {
    const doc = docs.imageOnly;
    expect(doc.pages[0].textLayer).toBe('none');
    expect(doc.pages[0].route).toMatch(/needs OCR/);
    expect(ofType(doc, 'figure')).toHaveLength(1);
    const [check] = await pageCheck((await fixtures()).imageOnly);
    expect(check).toMatchObject({ hasText: false, charCount: 0, likelyScan: true });
    expect(check.imageCoverage).toBeGreaterThan(0.95);
  });

  it('places boxes correctly on rotated and cropped pages', () => {
    const doc = docs.geometry;
    expect(doc.pages[0]).toMatchObject({ width: 792, height: 612, rotation: 90 });
    expect(doc.pages[1]).toMatchObject({ width: 400, height: 500, rotation: 0 });
    const rotated = doc.blocks.find((b) => b.text === 'Rotated page heading')!;
    expect(rotated.box!.left).toBeCloseTo(100 / 792, 2);
    expect(rotated.box!.top + rotated.box!.height).toBeCloseTo((100 + 18 * 0.207) / 612, 1);
    const cropped = doc.blocks.find((b) => b.text === 'Cropped page heading')!;
    expect(cropped.box!.left).toBeCloseTo(50 / 400, 2);
    expect(cropped.box!.top).toBeCloseTo((50 - 18 * 0.718) / 500, 2);
    expect(doc.blocks.some((b) => b.text.includes('outside the crop box'))).toBe(false);
  });
});
