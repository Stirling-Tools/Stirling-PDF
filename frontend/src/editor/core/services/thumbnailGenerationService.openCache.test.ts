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
  getCachedPDFDocument: (fileId: FileId, bytes: ArrayBuffer) => Promise<number>;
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
});
