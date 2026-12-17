import { describe, expect, it } from 'vitest';
import { chunk, pageCheck, parsePdf, readFacts, toMarkdown } from '../src/index.js';
import { fixtures, ofType, parseFixture } from './helpers.js';

describe('facts', () => {
  it('reads AcroForm fields, signatures and attachments', async () => {
    const facts = await readFacts((await fixtures()).form);
    const byName = Object.fromEntries(facts.formFields.map((f) => [f.name, f]));
    expect(byName.full_name).toMatchObject({ type: 'text', value: 'Jane Doe', page: 1 });
    expect(byName.agree).toMatchObject({ type: 'checkbox', value: true });
    expect(byName.country).toMatchObject({ type: 'combobox' });
    expect(byName.country.value).toEqual(['UK']);
    expect(byName.full_name.box!.left).toBeCloseTo(160 / 612, 2);
    expect(facts.signatures.present).toBe(true);
    expect(facts.signatures.fields[0].name).toBe('approver_signature');
    expect(facts.attachments).toEqual([{ name: 'notes.txt', size: 22, description: 'Reviewer notes' }]);
  });

  it('turns form widgets into blocks and fields', async () => {
    const doc = await parseFixture('form');
    expect(ofType(doc, 'checkbox')[0].text).toBe('agree: true');
    expect(ofType(doc, 'signature')).toHaveLength(1);
    expect(doc.fields!.full_name.value).toBe('Jane Doe');
    const [check] = await pageCheck((await fixtures()).form);
    expect(check.likelyForm).toBe(true);
  });

  it('warns about every kind of hidden text', async () => {
    const facts = await readFacts((await fixtures()).hiddenText);
    const reasons = Object.fromEntries(facts.hiddenText.map((h) => [h.reason, h.text]));
    expect(reasons).toEqual({
      white: 'white text nobody can see',
      tiny: 'tiny text',
      offpage: 'text placed off the page',
      invisible: 'invisible render mode text',
    });
  });

  it('reads metadata, outline levels, links and tagging', async () => {
    const facts = await readFacts((await fixtures()).headingsList);
    expect(facts.metadata).toMatchObject({ title: 'Parser Feature Guide', author: 'Stirling POC', subject: 'Fixture' });
    expect(facts.metadata.created).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(facts.outline).toEqual([
      { title: '1. Introduction', level: 1, page: 1 },
      { title: '1.1 Background', level: 2, page: 1 },
    ]);
    expect(facts.links).toEqual([expect.objectContaining({ page: 1, url: 'https://example.com/docs' })]);
    expect(facts.tagged).toBe(true);
  });

  it('does not consume the caller buffer', async () => {
    const data = (await fixtures()).ruledTable;
    const before = data.byteLength;
    await pageCheck(data);
    await readFacts(data);
    const doc = await parsePdf(data);
    expect(data.byteLength).toBe(before);
    expect(doc.blocks.length).toBeGreaterThan(0);
  });

  it('reports progress per page', async () => {
    const seen: string[] = [];
    await parsePdf((await fixtures()).twoColumn, { onPage: (p, t) => seen.push(`${p}/${t}`) });
    expect(seen).toEqual(['1/3', '2/3', '3/3']);
  });
});

describe('views', () => {
  it('renders markdown with headings, tables and lists', async () => {
    const md = toMarkdown(await parseFixture('ruledTable'));
    expect(md).toContain('# Quarterly Sales');
    expect(md).toContain('| Region | Q1 | Q2 | Q3 |\n| --- | --- | --- | --- |\n| North | 1,200 | 1,350 | 1,410 |');
    const list = toMarkdown(await parseFixture('headingsList'));
    expect(list).toContain('- First bullet point about speed.');
    expect(list).toContain('### 1.1 Background');
  });

  it('chunks by heading and by page with block ids and a size cap', async () => {
    const doc = await parseFixture('twoColumn');
    const ids = new Set(doc.blocks.map((b) => b.id));
    const byHeading = chunk(doc, { by: 'heading', maxChars: 600 });
    expect(byHeading.length).toBeGreaterThan(6);
    for (const c of byHeading) {
      expect(c.text.length).toBeLessThanOrEqual(600);
      expect(c.blockIds.every((id) => ids.has(id))).toBe(true);
    }
    expect(byHeading.find((c) => c.text.startsWith('## Section 1.2'))!.path).toEqual(['Two Column Layout Study', 'Section 1.2']);
    const byPage = chunk(doc, { by: 'page', maxChars: 100000 });
    expect(byPage.map((c) => c.pages)).toEqual([[1], [2], [3]]);
    expect(byPage.some((c) => c.text.includes('Acme Quarterly Review'))).toBe(false);
  });
});
