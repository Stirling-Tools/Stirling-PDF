/**
 * Page thumbnails for the page editor and previews. Rendered in the PDF render
 * worker where available (main thread stays free, and the worker's PDFium heap
 * is released when idle); on the main thread otherwise.
 */

import { FileId } from "@editor/types/file";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import {
  openRawDocumentSafe,
  closeRawDocument,
} from "@editor/services/pdfiumService";
import { renderPdfiumPageDataUrl } from "@editor/utils/pdfiumPageRender";
import { getDocumentBytes } from "@editor/services/documentBytesCache";
import {
  canRenderInWorker,
  releaseWorkerDocument,
  renderPagesInWorker,
  RenderWorkerUnavailable,
} from "@editor/services/pdfRenderWorkerClient";

export interface ThumbnailResult {
  pageNumber: number;
  thumbnail: string;
  success: boolean;
  error?: string;
}

interface ThumbnailGenerationOptions {
  scale?: number;
  quality?: number;
  batchSize?: number;
  parallelBatches?: number;
}

interface CachedThumbnail {
  thumbnail: string;
  lastUsed: number;
  sizeBytes: number;
  /** The file it was rendered from, so closing the file can drop it. */
  fileId?: string;
}

interface CachedPDFDocument {
  docPtr: number;
  lastUsed: number;
  refCount: number;
}

export class ThumbnailGenerationService {
  // Session-based thumbnail cache
  private thumbnailCache = new Map<
    FileId | string /* FIX ME: Page ID */,
    CachedThumbnail
  >();
  private maxCacheSizeBytes = 1024 * 1024 * 1024; // 1GB cache limit
  private currentCacheSize = 0;

  // PDF document cache to reuse PDF instances and avoid creating multiple workers
  private pdfDocumentCache = new Map<FileId, CachedPDFDocument>();
  private maxPdfCacheSize = 10; // Keep up to 10 PDF documents cached
  /** Opens still in flight, so a second render of the same file waits for the first open rather than leaking its own.
   *  Tagged with the forget generation it started in: a render after forgetFile must not join an open of the old bytes. */
  private pdfDocumentOpenings = new Map<
    FileId,
    { generation: number | undefined; open: Promise<number> }
  >();
  /** Bumped by forgetFile so a worker render still running for the file stops. */
  private forgetGenerations = new Map<FileId, number>();

  constructor(private maxWorkers: number = 10) {
    // PDF rendering requires DOM access, so we use optimized main thread processing
  }

  /** A cached PDFium document for the file, holding a reference the caller
   *  releases. Null when forgetFile ran while it opened: it is closed then. */
  private async getCachedPDFDocument(
    fileId: FileId,
    pdfArrayBuffer: ArrayBuffer,
  ): Promise<number | null> {
    const cached = this.pdfDocumentCache.get(fileId);
    if (cached) {
      cached.lastUsed = Date.now();
      cached.refCount++;
      return cached.docPtr;
    }

    const generation = this.forgetGenerations.get(fileId);
    const opening = this.pdfDocumentOpenings.get(fileId);
    if (opening && opening.generation === generation) {
      await opening.open;
      if (this.forgetGenerations.get(fileId) !== generation) return null;
      return this.getCachedPDFDocument(fileId, pdfArrayBuffer);
    }

    // Every cached document can be in use; the cache then runs over its size
    // until renders finish, rather than waiting on renders that wait on this.
    while (this.pdfDocumentCache.size >= this.maxPdfCacheSize) {
      if (!this.evictLeastRecentlyUsedPDF()) break;
    }

    const open = openRawDocumentSafe(
      pdfArrayBuffer,
      getPdfAccess(fileId)?.password,
    );
    this.pdfDocumentOpenings.set(fileId, { generation, open });
    let docPtr: number;
    try {
      docPtr = await open;
    } finally {
      if (this.pdfDocumentOpenings.get(fileId)?.open === open) {
        this.pdfDocumentOpenings.delete(fileId);
      }
    }
    if (this.forgetGenerations.get(fileId) !== generation) {
      void closeRawDocument(docPtr);
      return null;
    }

    this.pdfDocumentCache.set(fileId, {
      docPtr,
      lastUsed: Date.now(),
      refCount: 1,
    });

    return docPtr;
  }

  /**
   * Release a reference to a cached PDF document
   */
  private releasePDFDocument(fileId: FileId): void {
    const cached = this.pdfDocumentCache.get(fileId);
    if (cached) {
      cached.refCount--;
      // Don't destroy immediately - keep in cache for potential reuse
    }
  }

  /** Closes the least recently used document no render holds; false when every one is held. */
  private evictLeastRecentlyUsedPDF(): boolean {
    let oldestEntry: [FileId, CachedPDFDocument] | null = null;
    let oldestTime = Infinity;

    for (const [key, value] of this.pdfDocumentCache.entries()) {
      if (value.lastUsed < oldestTime && value.refCount === 0) {
        oldestTime = value.lastUsed;
        oldestEntry = [key, value];
      }
    }

    if (!oldestEntry) return false;
    void closeRawDocument(oldestEntry[1].docPtr);
    this.pdfDocumentCache.delete(oldestEntry[0]);
    return true;
  }

  /**
   * Generate thumbnails for multiple pages using main thread processing
   */
  async generateThumbnails(
    fileId: FileId,
    source: Blob | ArrayBuffer,
    pageNumbers: number[],
    options: ThumbnailGenerationOptions = {},
    onProgress?: (progress: {
      completed: number;
      total: number;
      thumbnails: ThumbnailResult[];
    }) => void,
  ): Promise<ThumbnailResult[]> {
    // Input validation
    if (!fileId || typeof fileId !== "string" || fileId.trim() === "") {
      throw new Error("generateThumbnails: fileId must be a non-empty string");
    }

    const sourceSize =
      source instanceof Blob ? source.size : (source?.byteLength ?? 0);
    if (sourceSize === 0) {
      throw new Error("generateThumbnails: source must not be empty");
    }

    if (!pageNumbers || pageNumbers.length === 0) {
      throw new Error("generateThumbnails: pageNumbers must not be empty");
    }

    const { scale = 0.2, quality = 0.8 } = options;

    if (canRenderInWorker()) {
      try {
        return await this.generateThumbnailsInWorker(
          fileId,
          source instanceof Blob ? source : new Blob([source]),
          pageNumbers,
          scale,
          quality,
          onProgress,
        );
      } catch (error) {
        if (!(error instanceof RenderWorkerUnavailable)) throw error;
      }
    }

    return await this.generateThumbnailsMainThread(
      fileId,
      source instanceof Blob ? await getDocumentBytes(source) : source,
      pageNumbers,
      scale,
      quality,
      onProgress,
    );
  }

  /** Batches keep progress flowing; the worker keeps the document open
   *  between them. */
  private async generateThumbnailsInWorker(
    fileId: FileId,
    source: Blob,
    pageNumbers: number[],
    scale: number,
    quality: number,
    onProgress?: (progress: {
      completed: number;
      total: number;
      thumbnails: ThumbnailResult[];
    }) => void,
  ): Promise<ThumbnailResult[]> {
    const password = getPdfAccess(fileId)?.password ?? "";
    const generation = this.forgetGenerations.get(fileId);
    const allResults: ThumbnailResult[] = [];
    const batchSize = 3;
    for (let i = 0; i < pageNumbers.length; i += batchSize) {
      const batch = pageNumbers.slice(i, i + batchSize);
      const rendered = await renderPagesInWorker(
        fileId,
        source,
        password,
        batch,
        scale,
        { applyRotation: false, format: "jpeg", quality },
      );
      // After forgetFile, results would re-cache what it dropped, and another
      // batch would reopen the document it released.
      if (this.forgetGenerations.get(fileId) !== generation) return [];
      const results = rendered.map(
        ({ pageNumber, thumbnail, error }): ThumbnailResult =>
          thumbnail
            ? { pageNumber, thumbnail, success: true }
            : {
                pageNumber,
                thumbnail: "",
                success: false,
                error: error ?? `Could not render page ${pageNumber}`,
              },
      );
      allResults.push(...results);
      onProgress?.({
        completed: Math.min(i + batch.length, pageNumbers.length),
        total: pageNumbers.length,
        thumbnails: results.filter((r) => r.success),
      });
    }
    return allResults;
  }

  /**
   * Main thread thumbnail generation with batching for UI responsiveness
   */
  private async generateThumbnailsMainThread(
    fileId: FileId,
    pdfArrayBuffer: ArrayBuffer,
    pageNumbers: number[],
    scale: number,
    quality: number,
    onProgress?: (progress: {
      completed: number;
      total: number;
      thumbnails: ThumbnailResult[];
    }) => void,
  ): Promise<ThumbnailResult[]> {
    const docPtr = await this.getCachedPDFDocument(fileId, pdfArrayBuffer);
    if (docPtr === null) return [];

    const allResults: ThumbnailResult[] = [];
    let completed = 0;
    const batchSize = 3; // Smaller batches for better UI responsiveness

    // Process pages in small batches
    for (let i = 0; i < pageNumbers.length; i += batchSize) {
      const batch = pageNumbers.slice(i, i + batchSize);

      // Process batch sequentially (to avoid canvas conflicts)
      for (const pageNumber of batch) {
        try {
          const thumbnail = await renderPdfiumPageDataUrl(
            docPtr,
            pageNumber - 1,
            scale,
            { applyRotation: false, format: "jpeg", quality },
          );
          if (!thumbnail) {
            throw new Error(`Could not render page ${pageNumber}`);
          }
          allResults.push({ pageNumber, thumbnail, success: true });
        } catch (error) {
          console.error(
            `Failed to generate thumbnail for page ${pageNumber}:`,
            error,
          );
          allResults.push({
            pageNumber,
            thumbnail: "",
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      }

      completed += batch.length;

      // Report progress
      if (onProgress) {
        onProgress({
          completed,
          total: pageNumbers.length,
          thumbnails: allResults.slice(-batch.length).filter((r) => r.success),
        });
      }

      // Yield control to prevent UI blocking
      await new Promise((resolve) => setTimeout(resolve, 1));
    }

    // Release reference to PDF document (don't destroy - keep in cache)
    this.releasePDFDocument(fileId);

    this.cleanupCompletedDocument(fileId);

    return allResults;
  }

  /**
   * Cache management
   */
  getThumbnailFromCache(pageId: string): string | null {
    const cached = this.thumbnailCache.get(pageId);
    if (cached) {
      cached.lastUsed = Date.now();
      return cached.thumbnail;
    }
    return null;
  }

  addThumbnailToCache(
    pageId: string,
    thumbnail: string,
    fileId?: string,
  ): void {
    const sizeBytes = thumbnail.length * 2; // Rough estimate for base64 string

    // Enforce cache size limits
    while (
      this.currentCacheSize + sizeBytes > this.maxCacheSizeBytes &&
      this.thumbnailCache.size > 0
    ) {
      this.evictLeastRecentlyUsed();
    }

    this.thumbnailCache.set(pageId, {
      thumbnail,
      lastUsed: Date.now(),
      sizeBytes,
      fileId,
    });

    this.currentCacheSize += sizeBytes;
  }

  private evictLeastRecentlyUsed(): void {
    let oldestEntry: [string, CachedThumbnail] | null = null;
    let oldestTime = Date.now();

    for (const [key, value] of this.thumbnailCache.entries()) {
      if (value.lastUsed < oldestTime) {
        oldestTime = value.lastUsed;
        oldestEntry = [key, value];
      }
    }

    if (oldestEntry) {
      this.thumbnailCache.delete(oldestEntry[0]);
      this.currentCacheSize -= oldestEntry[1].sizeBytes;
    }
  }

  getCacheStats() {
    return {
      size: this.thumbnailCache.size,
      sizeBytes: this.currentCacheSize,
      maxSizeBytes: this.maxCacheSizeBytes,
    };
  }

  stopGeneration(): void {
    // No-op since we removed workers
  }

  clearCache(): void {
    this.thumbnailCache.clear();
    this.currentCacheSize = 0;
  }

  clearPDFCache(): void {
    // Destroy all cached PDF documents using worker manager
    for (const [, cached] of this.pdfDocumentCache) {
      void closeRawDocument(cached.docPtr);
    }
    this.pdfDocumentCache.clear();
  }

  /** Drops everything held for a file that has left the workbench: its page
   *  thumbnails and any open copy of its document. */
  forgetFile(fileId: FileId): void {
    this.forgetGenerations.set(
      fileId,
      (this.forgetGenerations.get(fileId) ?? 0) + 1,
    );
    for (const [pageId, entry] of this.thumbnailCache) {
      if (entry.fileId !== fileId) continue;
      this.thumbnailCache.delete(pageId);
      this.currentCacheSize -= entry.sizeBytes;
    }
    this.clearPDFCacheForFile(fileId);
  }

  clearPDFCacheForFile(fileId: FileId): void {
    releaseWorkerDocument(fileId);
    const cached = this.pdfDocumentCache.get(fileId);
    if (cached) {
      void closeRawDocument(cached.docPtr);
      this.pdfDocumentCache.delete(fileId);
    }
  }

  /**
   * Clean up a PDF document from cache when thumbnail generation is complete
   * This frees up workers faster for better performance
   */
  cleanupCompletedDocument(fileId: FileId): void {
    const cached = this.pdfDocumentCache.get(fileId);
    if (cached && cached.refCount <= 0) {
      void closeRawDocument(cached.docPtr);
      this.pdfDocumentCache.delete(fileId);
    }
  }

  destroy(): void {
    this.clearCache();
    this.clearPDFCache();
  }
}

// Global singleton instance
export const thumbnailGenerationService = new ThumbnailGenerationService();
