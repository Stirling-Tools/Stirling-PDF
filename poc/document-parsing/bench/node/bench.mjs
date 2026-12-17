// Node bench: pdf.js text extraction or the full fast parser over N worker_threads, one unit per file.
// Usage: node bench.mjs <text|fast> <workers> <outdir|-> <file>...
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

if (isMainThread) {
  const [mode, n, outdir, ...files] = process.argv.slice(2);
  const t0 = performance.now();
  let next = 0;
  const rows = [];
  await Promise.all(
    Array.from({ length: Number(n) }, () =>
      new Promise((resolve) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { mode, outdir } });
        const feed = () => (next < files.length ? w.postMessage(files[next++]) : (w.terminate(), resolve()));
        w.on('message', (r) => (rows.push(r), feed()));
        w.on('error', (e) => (rows.push({ error: String(e) }), resolve()));
        w.once('online', feed);
      }),
    ),
  );
  const wall = performance.now() - t0;
  const pages = rows.reduce((s, r) => s + (r.pages ?? 0), 0);
  console.log(JSON.stringify({ engine: `node-${mode}`, threads: Number(n), wall_ms: wall, pages, pages_per_s: pages / (wall / 1e3), files: rows }));
} else {
  const { mode, outdir } = workerData;
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createRequire } = await import('node:module');
  const dataDir = createRequire(import.meta.url).resolve('pdfjs-dist/package.json').replace(/\\/g, '/').replace(/package\.json$/, '');
  const dataUrls = { cMapUrl: `${dataDir}cmaps/`, cMapPacked: true };
  const fast = mode === 'fast' ? await import('@stirling-poc/fast-parser') : null;
  parentPort.on('message', async (f) => {
    const s = performance.now();
    const name = basename(f);
    try {
      const data = new Uint8Array(readFileSync(f));
      let text = '';
      let pages = 0;
      if (fast) {
        const doc = await fast.parsePdf(data, { fileName: name });
        pages = doc.pages.length;
        text = doc.blocks.map((b) => b.text ?? '').join('\n');
      } else {
        const task = pdfjs.getDocument({ ...dataUrls, data, verbosity: 0, disableFontFace: true, useSystemFonts: false, stopAtErrors: false });
        const doc = await task.promise;
        pages = doc.numPages;
        for (let i = 1; i <= pages; i++) {
          const page = await doc.getPage(i);
          // 'ops' adds the pdf.js calls the fast parser makes, without its layout code.
          if (mode === 'ops') {
            await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
            await page.getAnnotations();
          }
          const tc = await page.getTextContent();
          text += tc.items.map((it) => it.str ?? '').join(' ') + '\f';
          page.cleanup();
        }
        await task.destroy();
      }
      if (outdir !== '-') writeFileSync(join(outdir, `${name}.txt`), text);
      parentPort.postMessage({ file: name, ms: performance.now() - s, pages, chars: text.length });
    } catch (e) {
      parentPort.postMessage({ file: name, ms: performance.now() - s, error: String(e?.message ?? e) });
    }
  });
}
