import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };

export interface PageSize {
  width: number;
  height: number;
}

// Served by the gateway (and proxied by Vite in dev) from pdfjs-dist.
const ASSETS = { standardFontDataUrl: "/pdfjs/standard_fonts/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true };

export interface OpenedPdf {
  pdf: PDFDocumentProxy;
  destroy: () => Promise<void>;
}

// pdf.js detaches the buffer it gets, so always hand it a copy.
export async function openPdf(bytes: Uint8Array): Promise<OpenedPdf> {
  const task = pdfjs.getDocument({ data: bytes.slice(), ...ASSETS });
  return { pdf: await task.promise, destroy: () => task.destroy() };
}

export async function pageSizes(pdf: PDFDocumentProxy): Promise<PageSize[]> {
  const out: PageSize[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
    out.push({ width: vp.width, height: vp.height });
  }
  return out;
}

export interface RenderJob {
  promise: Promise<void>;
  cancel: () => void;
}

export function renderPage(page: PDFPageProxy, canvas: HTMLCanvasElement, cssWidth: number): RenderJob {
  const base = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const vp = page.getViewport({ scale: (cssWidth / base.width) * dpr });
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  const task = page.render({ canvas, viewport: vp });
  return { promise: task.promise, cancel: () => task.cancel() };
}

export async function thumbnailDataUrl(bytes: Uint8Array, width = 220): Promise<string> {
  const { pdf, destroy } = await openPdf(bytes);
  try {
    const canvas = document.createElement("canvas");
    await renderPage(await pdf.getPage(1), canvas, width).promise;
    return canvas.toDataURL("image/png");
  } finally {
    void destroy();
  }
}
