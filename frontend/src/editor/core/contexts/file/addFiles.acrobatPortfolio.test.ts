import { beforeEach, describe, expect, test, vi } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";

import type { FileContextState } from "@editor/types/fileContext";
import type { FileId } from "@editor/types/file";
import { createNewStirlingFileStub } from "@editor/types/fileContext";

const storeStirlingFile = vi.hoisted(() => vi.fn());
const getStirlingFile = vi.hoisted(() => vi.fn());
const updateFileMetadata = vi.hoisted(() => vi.fn());
const generateThumbnailPairWithMetadata = vi.hoisted(() => vi.fn());
vi.mock("@editor/services/fileStorage", () => ({
  fileStorage: {
    storeStirlingFile,
    getStirlingFile,
    updateFileMetadata,
    updateThumbnail: vi.fn(),
  },
}));
vi.mock("@editor/utils/thumbnailUtils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@editor/utils/thumbnailUtils")>()),
  generateThumbnailPairWithMetadata,
  generateThumbnailForFile: vi.fn(),
}));

import {
  addFiles,
  addStirlingFileStubs,
} from "@editor/contexts/file/fileActions";

const FIXTURE = path.join(
  import.meta.dirname,
  "../../tests/test-fixtures/acrobat-sign-portfolio-aes.pdf",
);

const harness = () => ({
  stateRef: {
    current: {
      files: { ids: [], byId: {} },
      pinnedFiles: new Set(),
      ui: { selectedFileIds: [], selectedPageNumbers: [] },
    } as unknown as FileContextState,
  },
  filesRef: {
    current: new Map<FileId, File>(),
  },
  dispatch: vi.fn(),
  lifecycleManager: {
    updateStirlingFileStub: vi.fn(),
    removeFiles: vi.fn(),
    trackBlobUrl: vi.fn(),
  },
});

const portfolioFile = async () =>
  new File([new Uint8Array(await readFile(FIXTURE))], "portfolio.pdf", {
    type: "application/pdf",
  });

beforeEach(() => {
  storeStirlingFile.mockReset().mockResolvedValue(undefined);
  getStirlingFile.mockReset();
  updateFileMetadata.mockReset().mockResolvedValue(true);
  generateThumbnailPairWithMetadata.mockReset().mockResolvedValue({
    unrotated: { thumbnail: "", pageCount: 3, isEncrypted: false },
    rotated: { thumbnail: "", pageCount: 3, isEncrypted: false },
  });
});

describe("Acrobat Sign portfolio flattening on admission", () => {
  test("stores the merged PDF when the portfolio is uploaded", async () => {
    const h = harness();
    const [added] = await addFiles(
      {
        files: [await portfolioFile()],
        skipMetadataHydration: true,
        skipUploadTracking: true,
      },
      h.stateRef,
      h.filesRef,
      h.dispatch,
      h.lifecycleManager as never,
      false,
    );

    const doc = await PDFDocument.load(await added.arrayBuffer());
    expect(doc.getPageCount()).toBe(3);
    expect(added.name).toBe("portfolio.pdf");
  });

  test("flattens a portfolio restored from the library", async () => {
    const h = harness();
    const file = await portfolioFile();
    const stub = createNewStirlingFileStub(file, "library-id" as FileId);
    stub.processedFile = { pages: [], isEncrypted: true };
    getStirlingFile.mockResolvedValue(file);

    const [loaded] = await addStirlingFileStubs(
      [stub],
      { recordOpen: false },
      h.stateRef,
      h.filesRef,
      h.dispatch,
      h.lifecycleManager as never,
    );

    const doc = await PDFDocument.load(await loaded.arrayBuffer());
    expect(doc.getPageCount()).toBe(3);
  });
});
