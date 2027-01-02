// @vitest-environment jsdom
import { turnPurviewOn } from "@editor/tests/utils/purviewSwitch";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMetadataExtraction } from "@editor/hooks/tools/changeMetadata/useMetadataExtraction";
import { clearPdfAccess } from "@editor/services/pdfAccessService";
import {
  clearRightsManagedPdfs,
  isMicrosoftProtectedPdf,
} from "@editor/services/rightsManagedPdf";
import { createStirlingFile } from "@editor/types/fileContext";
import { allowConsole } from "@editor/tests/failOnConsole";
import {
  openInViewer,
  pdfFile,
  rememberSessionPassword,
  type FakePdf,
} from "@editor/tests/utils/protectedPdfFixtures";
import { TrappedStatus } from "@editor/types/metadata";

const pdfjs = vi.hoisted(() => ({ extractPDFMetadata: vi.fn() }));
const scope = vi.hoisted(() => ({
  files: [] as File[],
  stubs: [] as { id: string; parentFileId?: string }[],
}));

vi.mock("@editor/services/pdfMetadataService", () => ({
  extractPDFMetadata: pdfjs.extractPDFMetadata,
}));
vi.mock("@editor/services/apiClient", () => ({
  default: { post: vi.fn(), get: vi.fn() },
}));
vi.mock("@editor/utils/thumbnailUtils", () => ({
  generateThumbnailForFile: async () => "",
}));
vi.mock("@editor/hooks/tools/shared/useViewScopedFiles", () => ({
  useViewScopedFiles: () => scope.files,
  useViewScopedFileStubs: () => scope.stubs ?? [],
}));

const COVER = "%PDF-1.7 cover /MicrosoftIRMServices";
const REPORT = "%PDF-1.7 quarterly report";
const SECOND = "%PDF-1.7 second report";
const coverInfo = { Title: "Protected document", Author: "Microsoft" };
const reportInfo = { Title: "Quarterly report", Author: "Alice Example" };

function serveMetadata(...pdfs: FakePdf[]) {
  return async (file: File, password?: string) => {
    const text = new TextDecoder().decode(await file.arrayBuffer());
    const pdf = pdfs.find((candidate) => candidate.text === text);
    if (!pdf)
      return { success: false as const, error: "Invalid PDF structure." };
    if (pdf.password !== undefined && pdf.password !== password)
      return { success: false as const, error: "No password given" };
    const info = pdf.info ?? {};
    return {
      success: true as const,
      metadata: {
        title: String(info.Title ?? ""),
        author: String(info.Author ?? ""),
        subject: "",
        keywords: "",
        creator: "",
        producer: "",
        creationDate: "",
        modificationDate: "",
        trapped: TrappedStatus.UNKNOWN,
        customMetadata: [],
      },
    };
  };
}

function extract() {
  const updateParameter = vi.fn();
  const hook = renderHook(() => useMetadataExtraction({ updateParameter }));
  return Object.assign(updateParameter, { rerender: hook.rerender });
}

beforeEach(turnPurviewOn);

beforeEach(() => {
  pdfjs.extractPDFMetadata.mockReset();
  clearPdfAccess();
  clearRightsManagedPdfs();
});
afterEach(() => {
  scope.files = [];
});

describe("useMetadataExtraction with Purview on", () => {
  it("pre-fills an unprotected PDF as stored", async () => {
    const file = createStirlingFile(pdfFile(REPORT));
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata({ text: REPORT, info: reportInfo }),
    );

    const updateParameter = extract();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
  });

  it("pre-fills a password-protected PDF with the session password", async () => {
    const file = createStirlingFile(pdfFile(REPORT));
    rememberSessionPassword(file, "secret");
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata({ text: REPORT, password: "secret", info: reportInfo }),
    );

    const updateParameter = extract();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
    expect(updateParameter).toHaveBeenCalledWith("author", "Alice Example");
  });

  it("pre-fills an opened Purview PDF from its decrypted copy, not the cover", async () => {
    const file = createStirlingFile(pdfFile(COVER));
    await openInViewer(file, REPORT);
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata(
        { text: COVER, info: coverInfo },
        { text: REPORT, info: reportInfo },
      ),
    );

    const updateParameter = extract();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
    expect(updateParameter).not.toHaveBeenCalledWith(
      "title",
      "Protected document",
    );
  });

  it("waits for the viewer to open a Purview PDF instead of pre-filling the cover", async () => {
    const file = createStirlingFile(pdfFile(COVER));
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata(
        { text: COVER, info: coverInfo },
        { text: REPORT, info: reportInfo },
      ),
    );

    const updateParameter = extract();
    await act(() => isMicrosoftProtectedPdf(file));
    await act(() => openInViewer(file, REPORT));

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
    expect(updateParameter).not.toHaveBeenCalledWith(
      "title",
      "Protected document",
    );
  });

  it("does not copy a decrypted PDF's metadata onto other files in the run", async () => {
    const file = createStirlingFile(pdfFile(COVER));
    const other = createStirlingFile(pdfFile(REPORT));
    await openInViewer(file, REPORT);
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata(
        { text: COVER, info: coverInfo },
        { text: REPORT, info: reportInfo },
      ),
    );

    const updateParameter = extract();
    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
    updateParameter.mockClear();

    scope.files = [file, other];
    updateParameter.rerender();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", ""),
    );
    expect(updateParameter).toHaveBeenCalledWith("author", "");
    expect(updateParameter).not.toHaveBeenCalledWith(
      "title",
      "Quarterly report",
    );
  });

  it("re-reads the metadata when the first file changes", async () => {
    const first = createStirlingFile(pdfFile(REPORT));
    const second = createStirlingFile(pdfFile(SECOND));
    scope.files = [first];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata(
        { text: REPORT, info: reportInfo },
        { text: SECOND, info: { Title: "Second", Author: "Bob" } },
      ),
    );

    const updateParameter = extract();
    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );

    scope.files = [second];
    updateParameter.rerender();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Second"),
    );
  });

  it("keeps the fields when a run's output replaces its input", async () => {
    const first = createStirlingFile(pdfFile(REPORT));
    const output = createStirlingFile(pdfFile(SECOND));
    scope.files = [first];
    scope.stubs = [{ id: first.fileId }];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata(
        { text: REPORT, info: reportInfo },
        { text: SECOND, info: { Title: "Second", Author: "Bob" } },
      ),
    );

    const updateParameter = extract();
    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );

    scope.files = [output];
    scope.stubs = [{ id: output.fileId, parentFileId: first.fileId }];
    updateParameter.rerender();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(updateParameter).not.toHaveBeenCalledWith("title", "Second");
  });

  it("reads the next file after a file it could not read", async () => {
    allowConsole.warn(/Failed to extract metadata/);
    const broken = createStirlingFile(pdfFile("%PDF-1.7 unreadable"));
    const second = createStirlingFile(pdfFile(SECOND));
    scope.files = [broken];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata({ text: SECOND, info: { Title: "Second", Author: "Bob" } }),
    );

    const updateParameter = extract();
    await act(async () => {});

    scope.files = [second];
    updateParameter.rerender();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Second"),
    );
  });

  // The parameters hook hands back a new updater every render, so re-renders mid-read must not restart it.
  it("pre-fills once while re-rendering with a new updater during the read", async () => {
    const file = createStirlingFile(pdfFile(REPORT));
    scope.files = [file];
    pdfjs.extractPDFMetadata.mockImplementation(
      serveMetadata({ text: REPORT, info: reportInfo }),
    );
    const updateParameter = vi.fn();
    const { rerender } = renderHook(() =>
      useMetadataExtraction({
        updateParameter: (...args) => updateParameter(...args),
      }),
    );
    rerender();
    rerender();

    await waitFor(() =>
      expect(updateParameter).toHaveBeenCalledWith("title", "Quarterly report"),
    );
    await act(async () => {});
    const titleCalls = updateParameter.mock.calls.filter(
      ([key]) => key === "title",
    );
    expect(titleCalls).toEqual([["title", "Quarterly report"]]);
  });
});
