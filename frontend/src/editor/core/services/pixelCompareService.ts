import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import PixelCompareWorkerCtor from "@editor/workers/pixelCompareWorker?worker";
import { pdfWorkerManager } from "@editor/services/pdfWorkerManager";
import {
  ADDITION_HIGHLIGHT,
  REMOVAL_HIGHLIGHT,
  type ComparePixelPageResult,
  type CompareResultPixelData,
  type PixelCompareWorkerErrors,
  type PixelCompareWorkerPagePayload,
  type PixelCompareWorkerRequest,
  type PixelCompareWorkerResponse,
  type PixelCompareWorkerWarnings,
  type PixelRgb,
} from "@editor/types/compare";

const hexToRgb = (hex: string): PixelRgb => {
  const normalised = hex.replace("#", "");
  const value = parseInt(
    normalised.length === 3
      ? normalised
          .split("")
          .map((c) => c + c)
          .join("")
      : normalised,
    16,
  );
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
};

const DEFAULT_DIFF_COLOR: PixelRgb = hexToRgb(REMOVAL_HIGHLIGHT);
const DEFAULT_DIFF_COLOR_ALT: PixelRgb = hexToRgb(ADDITION_HIGHLIGHT);

export const revokePixelResult = (
  result: CompareResultPixelData | null | undefined,
): void => {
  if (!result) return;
  for (const page of result.pages) {
    URL.revokeObjectURL(page.baseImageUrl);
    URL.revokeObjectURL(page.comparisonImageUrl);
    URL.revokeObjectURL(page.diffImageUrl);
  }
};

export interface RunPixelCompareArgs {
  baseFile: File;
  comparisonFile: File;
  baseFileId: string;
  comparisonFileId: string;
  dpi: number;
  threshold: number;
  onProgress?: (pageNumber: number, totalPages: number) => void;
  onPageReady?: (page: ComparePixelPageResult) => void;
  signal?: { cancelled: boolean };
  warnings: PixelCompareWorkerWarnings;
  errors: PixelCompareWorkerErrors;
  concurrency?: number;
  diffColor?: PixelRgb;
  diffColorAlt?: PixelRgb;
}

const CSS_DPI = 72;

const formatWarning = (
  template: string,
  values: Record<string, string | number>,
): string =>
  template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) =>
    String(values[key] ?? ""),
  );

const blankImageData = (
  width: number,
  height: number,
  canvas: HTMLCanvasElement,
): ImageData => {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Unable to acquire 2D canvas context.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
};

const renderPageImageData = async (
  page: PDFPageProxy,
  scale: number,
  targetWidth: number,
  targetHeight: number,
  canvas: HTMLCanvasElement,
): Promise<ImageData> => {
  const viewport = page.getViewport({ scale });
  const renderedW = Math.round(viewport.width);
  const renderedH = Math.round(viewport.height);
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Unable to acquire 2D canvas context.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  const offsetX = Math.round((targetWidth - renderedW) / 2);
  const offsetY = Math.round((targetHeight - renderedH) / 2);
  ctx.save();
  ctx.translate(offsetX, offsetY);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  ctx.restore();
  return ctx.getImageData(0, 0, targetWidth, targetHeight);
};

export const runPixelCompare = async ({
  baseFile,
  comparisonFile,
  baseFileId,
  comparisonFileId,
  dpi,
  threshold,
  onProgress,
  onPageReady,
  signal,
  warnings,
  errors,
  diffColor = DEFAULT_DIFF_COLOR,
  diffColorAlt = DEFAULT_DIFF_COLOR_ALT,
}: RunPixelCompareArgs): Promise<CompareResultPixelData> => {
  if (signal?.cancelled) throw new Error("CANCELLED");

  const worker = new PixelCompareWorkerCtor();
  const pages: ComparePixelPageResult[] = [];
  const emittedUrls: string[] = [];
  const canvas = document.createElement("canvas");
  const scale = Math.max(0.5, dpi / CSS_DPI);
  const startedAt = performance.now();
  let baseDoc: PDFDocumentProxy | null = null;
  let compDoc: PDFDocumentProxy | null = null;

  const throwIfCancelled = () => {
    if (signal?.cancelled) throw new Error("CANCELLED");
  };

  try {
    const [openedBase, openedComp] = await Promise.all([
      pdfWorkerManager.createDocument(await baseFile.arrayBuffer()),
      pdfWorkerManager.createDocument(await comparisonFile.arrayBuffer()),
    ]);
    baseDoc = openedBase;
    compDoc = openedComp;
    const basePages = openedBase.numPages;
    const compPages = openedComp.numPages;
    const resultWarnings: string[] = [];
    if (basePages !== compPages) {
      resultWarnings.push(
        formatWarning(warnings.pageCountMismatch, {
          base: basePages,
          comparison: compPages,
          shared: Math.min(basePages, compPages),
        }),
      );
    }
    if (Math.max(basePages, compPages) === 0) {
      throw new Error(warnings.noPages);
    }

    let totalDiffPixels = 0;
    let totalPixelsCount = 0;
    let pagesWithChanges = 0;
    const totalPages = Math.max(basePages, compPages);

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      throwIfCancelled();
      onProgress?.(pageNumber, totalPages);
      const missingBase = pageNumber > basePages;
      const missingComparison = pageNumber > compPages;
      const basePage = missingBase
        ? null
        : await openedBase.getPage(pageNumber);
      const compPage = missingComparison
        ? null
        : await openedComp.getPage(pageNumber);
      let payload: PixelCompareWorkerPagePayload;
      try {
        const baseViewport = basePage?.getViewport({ scale }) ?? null;
        const compViewport = compPage?.getViewport({ scale }) ?? null;
        const targetWidth = Math.max(
          1,
          Math.round(
            Math.max(
              baseViewport?.width ?? 1,
              compViewport?.width ?? baseViewport?.width ?? 1,
            ),
          ),
        );
        const targetHeight = Math.max(
          1,
          Math.round(
            Math.max(
              baseViewport?.height ?? 1,
              compViewport?.height ?? baseViewport?.height ?? 1,
            ),
          ),
        );
        const sizeMismatch =
          baseViewport && compViewport
            ? Math.round(baseViewport.width) !==
                Math.round(compViewport.width) ||
              Math.round(baseViewport.height) !==
                Math.round(compViewport.height)
            : false;
        const [baseImageData, comparisonImageData] = await Promise.all([
          basePage
            ? renderPageImageData(
                basePage,
                scale,
                targetWidth,
                targetHeight,
                canvas,
              )
            : blankImageData(targetWidth, targetHeight, canvas),
          compPage
            ? renderPageImageData(
                compPage,
                scale,
                targetWidth,
                targetHeight,
                canvas,
              )
            : blankImageData(targetWidth, targetHeight, canvas),
        ]);
        const request: PixelCompareWorkerRequest = {
          type: "pixel-compare-page",
          payload: {
            pageNumber,
            width: targetWidth,
            height: targetHeight,
            baseImageData,
            comparisonImageData,
            threshold,
            sizeMismatch,
            ...(missingBase ? { missingBase: true } : {}),
            ...(missingComparison ? { missingComparison: true } : {}),
            errors,
            diffColor,
            diffColorAlt,
          },
        };
        payload = await new Promise<PixelCompareWorkerPagePayload>(
          (resolve, reject) => {
            const onMessage = (
              event: MessageEvent<PixelCompareWorkerResponse>,
            ) => {
              worker.removeEventListener("message", onMessage as EventListener);
              if (event.data?.type === "page") resolve(event.data.page);
              else if (event.data?.type === "error")
                reject(new Error(event.data.message));
              else reject(new Error("Pixel compare worker error"));
            };
            const onError = (event: ErrorEvent) => {
              worker.removeEventListener("message", onMessage as EventListener);
              reject(
                event.error ??
                  new Error(event.message || "Pixel compare worker error"),
              );
            };
            worker.addEventListener("message", onMessage as EventListener);
            worker.addEventListener("error", onError as EventListener);
            worker.postMessage(request, [
              baseImageData.data.buffer,
              comparisonImageData.data.buffer,
            ]);
          },
        );
      } finally {
        basePage?.cleanup();
        compPage?.cleanup();
      }

      const baseUrl = URL.createObjectURL(payload.baseBlob);
      const comparisonUrl = URL.createObjectURL(payload.comparisonBlob);
      const diffUrl = URL.createObjectURL(payload.diffBlob);
      emittedUrls.push(baseUrl, comparisonUrl, diffUrl);
      const pageResult: ComparePixelPageResult = {
        pageNumber: payload.pageNumber,
        width: payload.width,
        height: payload.height,
        baseImageUrl: baseUrl,
        comparisonImageUrl: comparisonUrl,
        diffImageUrl: diffUrl,
        diffPixels: payload.diffPixels,
        totalPixels: payload.totalPixels,
        diffRatio: payload.diffRatio,
        sizeMismatch: payload.sizeMismatch,
        ...(payload.missingBase ? { missingBase: true } : {}),
        ...(payload.missingComparison ? { missingComparison: true } : {}),
      };
      pages.push(pageResult);
      totalDiffPixels += payload.diffPixels;
      totalPixelsCount += payload.totalPixels;
      if (payload.diffPixels > 0) pagesWithChanges += 1;
      onPageReady?.(pageResult);
    }

    return {
      mode: "pixel",
      base: { fileId: baseFileId, fileName: baseFile.name },
      comparison: {
        fileId: comparisonFileId,
        fileName: comparisonFile.name,
      },
      pages,
      totals: {
        diffPixels: totalDiffPixels,
        totalPixels: totalPixelsCount,
        diffRatio:
          totalPixelsCount > 0 ? totalDiffPixels / totalPixelsCount : 0,
        pagesWithChanges,
        durationMs: performance.now() - startedAt,
        processedAt: Date.now(),
      },
      warnings: resultWarnings,
      settings: { dpi, threshold },
    };
  } catch (error) {
    for (const url of emittedUrls) URL.revokeObjectURL(url);
    throw error;
  } finally {
    worker.terminate();
    if (baseDoc) {
      try {
        await pdfWorkerManager.destroyDocument(baseDoc);
      } catch {
        /* swallow */
      }
    }
    if (compDoc) {
      try {
        await pdfWorkerManager.destroyDocument(compDoc);
      } catch {
        /* swallow */
      }
    }
  }
};
