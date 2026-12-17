import { buildFixtures } from '../scripts/fixtures.mjs';
import { parsePdf, type Block, type StirlingDocument } from '../src/index.js';

export type FixtureName = 'twoColumn' | 'threeColumn' | 'ruledTable' | 'borderlessTable' | 'headingsList' | 'labelValue' | 'form' | 'hiddenText' | 'imageOnly' | 'geometry';

let cache: Promise<Record<FixtureName, Uint8Array>> | null = null;

export function fixtures(): Promise<Record<FixtureName, Uint8Array>> {
  cache ??= buildFixtures() as Promise<Record<FixtureName, Uint8Array>>;
  return cache;
}

export async function parseFixture(name: FixtureName): Promise<StirlingDocument> {
  return parsePdf((await fixtures())[name], { fileName: `${name}.pdf` });
}

export const ofType = (doc: StirlingDocument, type: Block['type']) => doc.blocks.filter((b) => b.type === type);
