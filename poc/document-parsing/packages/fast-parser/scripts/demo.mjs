// Usage: npm run demo -- file.pdf [more.pdf] [--out dir]. Prints a summary and writes <name>.fast.json to out/.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chunk, parsePdf, toMarkdown, validate } from '../dist/index.js';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outDir = outIdx >= 0 ? resolve(args[outIdx + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '../out');
const files = args.filter((a, i) => a !== '--out' && i !== outIdx + 1 || outIdx < 0).filter((a) => a !== '--out');
if (!files.length) {
  console.error('usage: npm run demo -- file.pdf [more.pdf] [--out dir]');
  process.exit(1);
}

for (const file of files) {
  const path = resolve(file);
  const data = new Uint8Array(readFileSync(path));
  let doc;
  try {
    doc = await parsePdf(data, { fileName: basename(path) });
  } catch (err) {
    console.log(`\n== ${basename(path)}: failed to parse: ${err?.message ?? err}`);
    process.exitCode = 1;
    continue;
  }
  const check = validate(doc);
  const counts = {};
  for (const b of doc.blocks) counts[b.type] = (counts[b.type] ?? 0) + 1;
  const f = doc.facts;
  console.log(`\n== ${basename(path)}: ${doc.pages.length} page(s), ${doc.blocks.length} blocks, ${doc.run.totalMs} ms, schema ${check.valid ? 'valid' : 'INVALID'}`);
  if (!check.valid) console.log('  errors:', check.errors.slice(0, 5).join('; '));
  console.log('  blocks:', Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' '));
  for (const p of doc.pages) console.log(`  page ${p.page} ${p.width}x${p.height} rot=${p.rotation} conf=${p.confidence} ${p.ms}ms  ${p.route}`);
  for (const t of doc.blocks.filter((b) => b.type === 'table')) {
    const rows = Math.max(...t.cells.map((c) => c.row)) + 1;
    const cols = Math.max(...t.cells.map((c) => c.col)) + 1;
    console.log(`  table ${t.id}: ${rows}x${cols}, header=${t.cells.some((c) => c.header)}, conf=${t.confidence}`);
  }
  const heads = doc.blocks.filter((b) => b.type === 'title' || b.type === 'heading');
  if (heads.length) console.log('  outline:', heads.map((h) => `${h.type === 'title' ? 'T' : 'H' + h.level} ${h.text}`).join(' | '));
  if (Object.keys(doc.fields).length) console.log('  fields:', Object.entries(doc.fields).map(([k, v]) => `${k}=${v.value}`).join(', '));
  console.log(
    `  facts: title=${f.metadata.title ?? '-'} outline=${f.outline.length} labels=${f.pageLabels ? f.pageLabels.join(',') : '-'} formFields=${f.formFields.length} ` +
      `attachments=${f.attachments.length} links=${f.links.length} signatures=${f.signatures.present} hidden=${f.hiddenText.map((h) => h.reason).join(',') || '-'} tagged=${f.tagged}`,
  );
  console.log(`  chunks: ${chunk(doc, { by: 'heading', maxChars: 1200 }).length} by heading, ${chunk(doc, { by: 'page', maxChars: 1200 }).length} by page`);
  const target = outDir;
  mkdirSync(target, { recursive: true });
  const stem = basename(path).replace(/\.pdf$/i, '');
  writeFileSync(resolve(target, `${stem}.fast.json`), JSON.stringify(doc, null, 2));
  writeFileSync(resolve(target, `${stem}.fast.md`), toMarkdown(doc));
  console.log(`  wrote ${resolve(target, `${stem}.fast.json`)} and .md`);
}
