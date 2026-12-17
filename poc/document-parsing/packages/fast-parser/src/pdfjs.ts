// Loads pdf.js once: the legacy build in Node, the modern build in browsers and workers.
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api.js';

export interface OpenPdf {
  doc: PDFDocumentProxy;
  close(): Promise<void>;
}

type PdfJsModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let modulePromise: Promise<PdfJsModule> | null = null;
let pendingWorker: { workerSrc?: string; workerPort?: unknown } | null = null;

export function detectRuntime(): 'node' | 'browser' {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return proc?.versions?.node ? 'node' : 'browser';
}

export async function loadPdfJs(): Promise<PdfJsModule> {
  if (!modulePromise) {
    modulePromise = (detectRuntime() === 'node'
      ? import('pdfjs-dist/legacy/build/pdf.mjs')
      : (import('pdfjs-dist/build/pdf.mjs') as unknown as Promise<PdfJsModule>)
    ).then((mod) => {
      mod.VerbosityLevel && mod.GlobalWorkerOptions && applyWorker(mod);
      return mod;
    });
  }
  return modulePromise;
}

function applyWorker(mod: PdfJsModule): void {
  if (!pendingWorker) return;
  if (pendingWorker.workerSrc) mod.GlobalWorkerOptions.workerSrc = pendingWorker.workerSrc;
  if (pendingWorker.workerPort) {
    (mod.GlobalWorkerOptions as { workerPort: unknown }).workerPort = pendingWorker.workerPort;
  }
}

/** Browser callers supply the pdf.js worker (URL or an existing Worker port). Node needs nothing. */
export function configurePdfJs(opts: { workerSrc?: string; workerPort?: unknown }): void {
  pendingWorker = { ...opts };
  if (modulePromise) void modulePromise.then(applyWorker);
}

let nodeDataDir: string | null | undefined;

// Node has no fetch base for pdf.js data; without CMaps, CJK text in CID fonts comes out empty.
async function nodeDataUrls(): Promise<{ cMapUrl?: string; cMapPacked?: boolean }> {
  if (detectRuntime() !== 'node') return {};
  if (nodeDataDir === undefined) {
    try {
      const spec = 'node:module';
      const { createRequire } = (await import(/* @vite-ignore */ spec)) as { createRequire: (u: string) => { resolve: (id: string) => string } };
      const pkg = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
      nodeDataDir = pkg.replace(/\\/g, '/').replace(/package\.json$/, '');
    } catch {
      nodeDataDir = null;
    }
  }
  return nodeDataDir
    ? { cMapUrl: `${nodeDataDir}cmaps/`, cMapPacked: true }
    : {};
}

export async function openPdf(data: Uint8Array): Promise<OpenPdf> {
  const pdfjs = await loadPdfJs();
  // pdf.js may detach the buffer it is given, so hand it a copy.
  const task = pdfjs.getDocument({
    ...(await nodeDataUrls()),
    data: data.slice(),
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    disableFontFace: true,
    fontExtraProperties: true,
    useSystemFonts: false,
    stopAtErrors: false,
  });
  const doc = await task.promise;
  return { doc, close: () => task.destroy() };
}

export async function pdfjsOps(): Promise<Record<string, number>> {
  return (await loadPdfJs()).OPS as unknown as Record<string, number>;
}
