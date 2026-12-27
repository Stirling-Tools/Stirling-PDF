// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { useReviewFontEmbeddingBridge } from "@editor/tools/pdfTextEditor/hooks/useReviewFontEmbeddingBridge";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";
import type { FileId } from "@editor/types/file";

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  exportPdf: vi.fn(),
  enabled: true as boolean | null,
}));

vi.mock("@editor/services/apiClient", () => ({
  default: { post: mocks.post },
}));
vi.mock("@editor/services/backendReadinessGuard", () => ({
  ensureBackendReady: async () => true,
}));
vi.mock("@editor/services/policyFileGuard", () => ({
  assertFilesNotBlocked: () => {},
}));
vi.mock("@editor/hooks/useEndpointConfig", () => ({
  useEndpointEnabled: () => ({
    enabled: mocks.enabled,
    loading: mocks.enabled === null,
  }),
}));
vi.mock("@editor/tools/pdfTextEditor/util/exportPdf", () => ({
  exportToBlob: mocks.exportPdf,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

const FILE_ID = "file-1" as FileId;

function makeDoc({ signed = false } = {}): EditorDocument {
  return {
    module: {
      FPDF_GetSecurityHandlerRevision: () => -1,
      FPDF_GetSignatureCount: () => (signed ? 1 : 0),
      FPDF_GetSignatureObject: () => 1,
      FPDFSignatureObj_GetContents: () => 64,
    },
    pageCount: 0,
    loadedPages: () => [],
    documentLanguage: () => null,
    conformanceClaim: () => null,
    markedTagged: () => false,
    documentTitle: () => null,
    documentTitleComplete: () => false,
    tabOrderFollowsStructure: () => false,
    languagesInUse: () => [],
    onArtifactKinds: () => () => {},
    dispose: vi.fn(),
  } as unknown as EditorDocument;
}

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function setup({ unsaved = false, signed = false } = {}) {
  const store = new EditorStore();
  await store.setDocument(makeDoc({ signed }));
  const onComplete = vi.fn(async (_file: File, isCurrent: () => boolean) => {
    expect(isCurrent()).toBe(true);
    return true;
  });
  const { result, rerender } = renderHook(() =>
    useReviewFontEmbeddingBridge({
      store,
      state: { ...store.getState(), dirty: unsaved },
      sourceFileId: FILE_ID,
      fileName: "report.pdf",
      reviewing: true,
      onComplete,
    }),
  );
  return { store, onComplete, result, rerender };
}

beforeEach(() => {
  mocks.enabled = true;
  mocks.exportPdf.mockResolvedValue(new Blob(["edited"]));
  mocks.post.mockResolvedValue({ data: new Blob(["embedded"]) });
});

afterEach(() => {
  vi.clearAllMocks();
  reviewFontEmbedding.set({ open: null, requested: null });
});

describe("useReviewFontEmbeddingBridge", () => {
  it("sends the requested file to the server and reopens the result", async () => {
    reviewFontEmbedding.set({ requested: FILE_ID });
    const { onComplete } = await setup();

    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    const [endpoint, form] = mocks.post.mock.calls[0];
    expect(endpoint).toBe("/api/v1/misc/embed-fonts");
    expect((form as FormData).get("fileInput")).toBeInstanceOf(File);
    const result = onComplete.mock.calls[0][0];
    expect(result.name).toBe("report.pdf");
    expect(await readText(result)).toBe("embedded");
    expect(reviewFontEmbedding.get().requested).toBeNull();
  });

  it("never sends a document with unsaved edits", async () => {
    reviewFontEmbedding.set({ requested: FILE_ID });
    await setup({ unsaved: true });

    await waitFor(() =>
      expect(reviewFontEmbedding.get().open).toMatchObject({
        fileId: FILE_ID,
        unsaved: true,
      }),
    );
    expect(reviewFontEmbedding.get().requested).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("shows the server's reason for a refusal and keeps the document", async () => {
    mocks.post.mockRejectedValue(
      Object.assign(new Error("Request failed with status code 400"), {
        isAxiosError: true,
        response: {
          status: 400,
          data: new Blob([
            JSON.stringify({ detail: "No installed font has them" }),
          ]),
        },
      }),
    );
    reviewFontEmbedding.set({ requested: FILE_ID });
    const { store, onComplete } = await setup();

    await waitFor(() =>
      expect(store.getState().error).toBe("No installed font has them"),
    );
    expect(onComplete).not.toHaveBeenCalled();
    expect(store.getState().loading).toBe(false);
    expect(reviewFontEmbedding.get().open?.running).toBe(false);
  });

  it("never sends a signed document, whose signature a rewrite would break", async () => {
    reviewFontEmbedding.set({ requested: FILE_ID });
    await setup({ signed: true });

    await waitFor(() =>
      expect(reviewFontEmbedding.get().open?.editable).toBe(false),
    );
    expect(reviewFontEmbedding.get().requested).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("holds a request until the endpoint lookup answers", async () => {
    mocks.enabled = null;
    reviewFontEmbedding.set({ requested: FILE_ID });
    const { onComplete, rerender } = await setup();

    await waitFor(() =>
      expect(reviewFontEmbedding.get().open?.editable).toBe(false),
    );
    expect(reviewFontEmbedding.get().requested).toBe(FILE_ID);

    mocks.enabled = true;
    rerender();
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(reviewFontEmbedding.get().requested).toBeNull();
  });

  it("offers nothing while the endpoint is off", async () => {
    mocks.enabled = false;
    reviewFontEmbedding.set({ requested: FILE_ID });
    await setup();

    await waitFor(() =>
      expect(reviewFontEmbedding.get().open?.editable).toBe(false),
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("embeds when asked directly, the caller having saved, and says the file is still open", async () => {
    const { onComplete, result } = await setup({ unsaved: true });

    expect(result.current.available).toBe(true);
    let stillOpen = false;
    await act(async () => {
      stillOpen = await result.current.embed();
    });
    expect(stillOpen).toBe(true);
    expect(onComplete).toHaveBeenCalled();
  });

  it("keeps the document open after a refusal, so what asked can go on with it", async () => {
    mocks.post.mockRejectedValue(new Error("No installed font has them"));
    const { store, result } = await setup();

    let stillOpen = false;
    await act(async () => {
      stillOpen = await result.current.embed();
    });
    expect(stillOpen).toBe(true);
    expect(store.getState().error).toBe("No installed font has them");
  });

  it("cannot say whether it can embed until the endpoint lookup answers", async () => {
    mocks.enabled = null;
    const { result, rerender } = await setup();
    expect(result.current.available).toBeNull();

    mocks.enabled = false;
    rerender();
    expect(result.current.available).toBe(false);
  });
});
