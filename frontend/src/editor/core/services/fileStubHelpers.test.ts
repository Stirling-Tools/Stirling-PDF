import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileId } from "@editor/types/file";
import type { StirlingFileStub } from "@editor/types/fileContext";
import { generateProcessedFileMetadata } from "@editor/contexts/file/fileActions";
import { createStirlingFilesAndStubs } from "@editor/services/fileStubHelpers";

vi.mock("@editor/contexts/file/fileActions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@editor/contexts/file/fileActions")>();
  return {
    ...actual,
    generateProcessedFileMetadata: vi.fn(),
  };
});

const parentStub = {
  id: "parent" as FileId,
  name: "sample.pdf",
  size: 10,
  type: "application/pdf",
  lastModified: 1,
  versionNumber: 1,
  processedFile: {
    totalPages: 2,
    thumbnailUrl: "data:image/png;base64,old",
    pages: [
      { pageNumber: 1, thumbnail: "data:image/png;base64,old" },
      { pageNumber: 2 },
    ],
  },
} satisfies StirlingFileStub;

const file = new File(["%PDF-1.4"], "sample.pdf", {
  type: "application/pdf",
});

const mockedGenerate = vi.mocked(generateProcessedFileMetadata);

beforeEach(() => {
  mockedGenerate.mockReset();
});

describe("createStirlingFilesAndStubs", () => {
  it("reuses the parent metadata without parsing when allowed", async () => {
    const { stubs } = await createStirlingFilesAndStubs(
      [file],
      parentStub,
      "pdfTextEditor",
      undefined,
      { reuseParentMetadata: true },
    );

    expect(mockedGenerate).not.toHaveBeenCalled();
    const stub = stubs[0];
    expect(stub.thumbnailUrl).toBe("data:image/png;base64,old");
    expect(stub.processedFile?.totalPages).toBe(2);
    expect(stub.processedFile?.thumbnailUrl).toBe("data:image/png;base64,old");
    expect(stub.processedFile?.pages).toEqual(parentStub.processedFile.pages);
    expect(stub.processedFile?.pages).not.toBe(parentStub.processedFile.pages);
    expect(stub.processedFile?.lastProcessed).toEqual(expect.any(Number));
  });

  it("generates fresh metadata by default", async () => {
    mockedGenerate.mockResolvedValue({
      totalPages: 3,
      thumbnailUrl: "data:image/png;base64,new",
      pages: [{ pageNumber: 1, thumbnail: "data:image/png;base64,new" }],
    });

    const { stubs } = await createStirlingFilesAndStubs(
      [file],
      parentStub,
      "ocr",
    );

    expect(mockedGenerate).toHaveBeenCalledWith(file);
    expect(stubs[0].thumbnailUrl).toBe("data:image/png;base64,new");
    expect(stubs[0].processedFile?.totalPages).toBe(3);
  });
});
