// Writes the generated test PDFs to out/fixtures so the demo can run on them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixtures } from './fixtures.mjs';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../out/fixtures');
mkdirSync(dir, { recursive: true });
for (const [name, bytes] of Object.entries(await buildFixtures())) {
  writeFileSync(resolve(dir, `${name}.pdf`), bytes);
  console.log(`wrote ${resolve(dir, `${name}.pdf`)} (${bytes.length} bytes)`);
}
