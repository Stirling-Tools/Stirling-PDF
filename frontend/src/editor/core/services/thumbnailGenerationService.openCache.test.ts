import { describe, expect, it, vi } from "vitest";

const pdfium = vi.hoisted(() => ({
  openRawDocumentSafe: vi.fn(),
  closeRawDocument: vi.fn(),
}));
vi.mock("@editor/services/pdfiumService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@editor/services/pdfiumService")>()),
  openRawDocumentSafe: pdfium.openRawDocumentSafe,
  closeRawDocument: pdfium.closeRawDocument,
}));

import { ThumbnailGenerationService } from "@editor/services/thumbnailGenerationService";
import type { FileId } from "@editor/types/file";

type CacheInternals = {
  getCachedPDFDocument: (
    fileId: FileId,
    bytes: ArrayBuffer,
  ) => Promise<number | null>;
  forgetFile: (fileId: FileId) => void;
  pdfDocumentCache: Map<FileId, { docPtr: number; refCount: number }>;
};

describe("the main-thread document cache", () => {
  it("opens a file once for two renders that start together", async () => {
    let finishOpen: (docPtr: number) => void = () => {};
    pdfium.openRawDocumentSafe.mockImplementationOnce(
      () => new Promise<number>((resolve) => (finishOpen = resolve)),
    );
    const service =
      new ThumbnailGenerationService() as unknown as CacheInternals;
    const file = "f" as FileId;

    const first = service.getCachedPDFDocument(file, new ArrayBuffer(8));
    const second = service.getCachedPDFDocument(file, new ArrayBuffer(8));
    finishOpen(7);

    expect(await first).toBe(7);
    expect(await second).toBe(7);
    expect(pdfium.openRawDocumentSafe).toHaveBeenCalledTimes(1);
    expect(service.pdfDocumentCache.get(file)?.refCount).toBe(2);
  });

  it("keeps a render after forgetFile off an open of the old bytes", async () => {
    let finishOld: (docPtr: number) => void = () => {};
    pdfium.openRawDocumentSafe
      .mockImplementationOnce(
        () => new Promise<number>((resolve) => (finishOld = resolve)),
      )
      .mockImplementationOnce(async () => 9);
    pdfium.closeRawDocument.mockClear();
    const service =
      new ThumbnailGenerationService() as unknown as CacheInternals;
    const file = "f" as FileId;
    const oldBytes = new ArrayBuffer(8);
    const newBytes = new ArrayBuffer(16);

    const stale = service.getCachedPDFDocument(file, oldBytes);
    service.forgetFile(file);
    const fresh = service.getCachedPDFDocument(file, newBytes);
    finishOld(7);

    expect(await stale).toBeNull();
    expect(await fresh).toBe(9);
    expect(pdfium.openRawDocumentSafe).toHaveBeenLastCalledWith(
      newBytes,
      undefined,
    );
    expect(pdfium.closeRawDocument).toHaveBeenCalledWith(7);
    expect(service.pdfDocumentCache.get(file)?.docPtr).toBe(9);
  });

  it("keeps a render that joined an open off the cache once forgetFile ran", async () => {
    let finishOld: (docPtr: number) => void = () => {};
    pdfium.openRawDocumentSafe.mockImplementationOnce(
      () => new Promise<number>((resolve) => (finishOld = resolve)),
    );
    pdfium.openRawDocumentSafe.mockClear();
    const service =
      new ThumbnailGenerationService() as unknown as CacheInternals;
    const file = "f" as FileId;

    const opener = service.getCachedPDFDocument(file, new ArrayBuffer(8));
    const joiner = service.getCachedPDFDocument(file, new ArrayBuffer(8));
    service.forgetFile(file);
    finishOld(7);

    expect(await opener).toBeNull();
    expect(await joiner).toBeNull();
    expect(pdfium.openRawDocumentSafe).toHaveBeenCalledTimes(1);
    expect(service.pdfDocumentCache.has(file)).toBe(false);
  });

  it("opens past a full cache when every cached file is in use", async () => {
    let next = 1;
    pdfium.openRawDocumentSafe.mockImplementation(async () => next++);
    const service =
      new ThumbnailGenerationService() as unknown as CacheInternals;

    for (let i = 0; i < 10; i++) {
      await service.getCachedPDFDocument(
        `held${i}` as FileId,
        new ArrayBuffer(8),
      );
    }
    const docPtr = await service.getCachedPDFDocument(
      "extra" as FileId,
      new ArrayBuffer(8),
    );

    expect(docPtr).toBe(11);
    expect(pdfium.closeRawDocument).not.toHaveBeenCalled();
    expect(service.pdfDocumentCache.size).toBe(11);
  });

  it("closes the least recently used idle file to make room", async () => {
    let next = 1;
    pdfium.openRawDocumentSafe.mockImplementation(async () => next++);
    pdfium.closeRawDocument.mockClear();
    const service =
      new ThumbnailGenerationService() as unknown as CacheInternals;

    for (let i = 0; i < 10; i++) {
      await service.getCachedPDFDocument(`f${i}` as FileId, new ArrayBuffer(8));
    }
    for (const entry of service.pdfDocumentCache.values()) entry.refCount = 0;
    await service.getCachedPDFDocument("extra" as FileId, new ArrayBuffer(8));

    expect(pdfium.closeRawDocument).toHaveBeenCalledTimes(1);
    expect(service.pdfDocumentCache.size).toBe(10);
  });
});
