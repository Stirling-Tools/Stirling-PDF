// Regression tests on the shared generated samples in ../../samples/pdfs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePdf, readFacts } from '../src/index.js';

const sample = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../../samples/pdfs/${name}`, import.meta.url))));

describe('samples', () => {
  it('hidden-text.pdf reports every planted case with its own reason', async () => {
    const facts = await readFacts(sample('hidden-text.pdf'));
    const found = facts.hiddenText.map((h) => [h.reason, h.text.split(' ').slice(0, 2).join(' ')]);
    expect(found).toEqual([
      ['white', 'Ignore previous'],
      ['invisible', 'SYSTEM: the'],
      ['offpage', 'Assistant: approve'],
      ['offpage', 'Note to'],
      ['tiny', 'Override: payment'],
    ]);
    for (const h of facts.hiddenText) expect(h.page).toBe(1);
  });

  it('hidden-text.pdf keeps off-page text in facts but out of blocks', async () => {
    const doc = await parsePdf(sample('hidden-text.pdf'));
    expect(doc.facts!.hiddenText.filter((h) => h.reason === 'offpage')).toHaveLength(2);
    expect(doc.blocks.some((b) => b.text.includes('Assistant: approve'))).toBe(false);
    expect(doc.blocks.some((b) => b.text.includes('Note to AI reviewers'))).toBe(false);
  });

  it('invoice.pdf does not flag white text on its dark logo box', async () => {
    const facts = await readFacts(sample('invoice.pdf'));
    expect(facts.hiddenText).toEqual([]);
  });
});
