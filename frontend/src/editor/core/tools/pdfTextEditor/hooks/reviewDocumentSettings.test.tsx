// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { useSyncExternalStore } from "react";
import { act, renderHook } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { FileId } from "@editor/types/file";
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { useReviewLanguageBridge } from "@editor/tools/pdfTextEditor/hooks/useReviewLanguageBridge";
import { useReviewDocumentTitleBridge } from "@editor/tools/pdfTextEditor/hooks/useReviewDocumentTitleBridge";
import { useReviewStart } from "@editor/tools/pdfTextEditor/hooks/useReviewStart";
import {
  clearEditorSession,
  setEditorSession,
  type EditorSession,
} from "@editor/tools/pdfTextEditor/store/EditorSession";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import { reviewLanguage } from "@editor/tools/pdfTextEditor/store/reviewLanguage";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import {
  reviewMode,
  type ReviewModeState,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import {
  buildClassicPdf,
  streamBody,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

// The report's document-wide settings land in the review as unsaved edits: saving
// them at once would also save every tag edit still pending, past Discard's reach.

const FILE_ID = "file-1" as FileId;
const NO_FONT_EMBEDDING = {
  available: false,
  embedFirst: async () => true,
};

/**
 * One page, with a structure tree but not flagged as tagged, in English;
 * `infoTitle` goes in an Info dictionary and `xmpTitle` in an XMP packet.
 */
function unflaggedPdf(infoTitle?: string, xmpTitle?: string): Uint8Array {
  const info = infoTitle
    ? [{ num: 7, body: `<< /Title (${infoTitle}) >>` }]
    : [];
  const metadata = xmpTitle
    ? [
        {
          num: 8,
          body: streamBody(
            "/Type /Metadata /Subtype /XML",
            `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
              `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">` +
              `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmpTitle}</rdf:li></rdf:Alt></dc:title>` +
              `</rdf:Description></rdf:RDF></x:xmpmeta>`,
          ),
        },
      ]
    : [];
  return buildClassicPdf(
    [
      {
        num: 1,
        body:
          "<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /StructTreeRoot 6 0 R " +
          `/MarkInfo << /Marked false >>${xmpTitle ? " /Metadata 8 0 R" : ""} >>`,
      },
      { num: 2, body: "<< /Type /Pages /Kids [4 0 R] /Count 1 >>" },
      {
        num: 3,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 4,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R " +
          "/Resources << /Font << /F1 3 0 R >> >> >>",
      },
      { num: 5, body: streamBody("", "BT /F1 10 Tf 72 400 Td (Body) Tj ET") },
      { num: 6, body: "<< /Type /StructTreeRoot /K [] >>" },
      ...info,
      ...metadata,
    ],
    1,
    infoTitle ? " /Info 7 0 R" : "",
  );
}

async function openStore(bytes = unflaggedPdf()): Promise<EditorStore> {
  const store = new EditorStore();
  const doc = await EditorDocument.open(bytes);
  await store.setDocument(doc);
  const page = doc.page(0);
  store.publishPages([
    {
      pageIndex: 0,
      width: page.width,
      height: page.height,
      dirty: false,
      revision: 0,
      runs: [],
      images: [],
      shapes: [],
      display: page.display.toData(),
    } satisfies PageSnapshot,
  ]);
  return store;
}

function fakeSession(): EditorSession {
  return {
    fileName: "file.pdf",
    save: vi.fn(),
    download: vi.fn(),
    pickImage: vi.fn(),
    insertImage: vi.fn(),
    revealPage: vi.fn(),
    mergeSelection: vi.fn(),
    ungroupSelection: vi.fn(),
    changeDocument: vi.fn(),
    pageSize: vi.fn(() => null),
  };
}

function useStoreState(store: EditorStore) {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.getState(),
  );
}

beforeAll(async () => {
  const wasmBytes = await readFile(
    createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(wasmBytes, {
          headers: { "Content-Type": "application/wasm" },
        }),
    ),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  reviewMode.close();
  reviewLanguage.set({ open: null, requested: null });
  reviewDocumentTitle.set({ open: null, requested: null });
});

describe("report settings applied in the review", () => {
  it("applies the report's language as an unsaved edit", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    reviewLanguage.set({ requested: { fileId: FILE_ID, language: "en-IE" } });

    renderHook(() =>
      useReviewLanguageBridge(store, useStoreState(store), FILE_ID, true),
    );

    expect(store.document?.documentLanguage()).toBe("en-IE");
    expect(store.getState().dirty).toBe(true);
    expect(reviewLanguage.get().open?.language).toBe("en-IE");
    expect(session.save).not.toHaveBeenCalled();
    act(() => store.undo());
    expect(store.document?.documentLanguage()).toBe("en-US");
    expect(store.getState().dirty).toBe(false);
    clearEditorSession(session);
    store.dispose();
  });

  it("applies the report's title as an unsaved edit", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    reviewDocumentTitle.set({
      requested: { fileId: FILE_ID, title: "Annual report" },
    });

    renderHook(() =>
      useReviewDocumentTitleBridge(store, useStoreState(store), FILE_ID, true),
    );

    expect(store.document?.documentTitle()).toBe("Annual report");
    expect(store.getState().dirty).toBe(true);
    expect(reviewDocumentTitle.get().open).toMatchObject({
      title: "Annual report",
      complete: true,
    });
    expect(session.save).not.toHaveBeenCalled();
    act(() => store.undo());
    expect(store.document?.documentTitle()).toBeNull();
    expect(store.getState().dirty).toBe(false);
    clearEditorSession(session);
    store.dispose();
  });

  it("writes the file's own title for a request that names none", async () => {
    const store = await openStore(unflaggedPdf("Old", "Current"));
    reviewDocumentTitle.set({ requested: { fileId: FILE_ID, title: null } });

    renderHook(() =>
      useReviewDocumentTitleBridge(store, useStoreState(store), FILE_ID, true),
    );

    expect(store.document?.documentTitle()).toBe("Current");
    expect(store.getState().dirty).toBe(true);
    expect(reviewDocumentTitle.get().open).toMatchObject({
      title: "Current",
      complete: true,
    });
    store.dispose();
  });

  it("opens a file whose title is only in Info with no unsaved edit", async () => {
    const store = await openStore(unflaggedPdf("Shown"));

    renderHook(() =>
      useReviewDocumentTitleBridge(store, useStoreState(store), FILE_ID, true),
    );

    expect(store.getState().dirty).toBe(false);
    expect(reviewDocumentTitle.get().open).toMatchObject({
      title: "Shown",
      complete: false,
    });
    store.dispose();
  });

  it("flags the document as tagged as an unsaved edit", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    const startAt: ReviewModeState["startAt"] = {
      fileId: FILE_ID,
      pageIndex: 0,
      target: "markedTagged",
    };

    const { unmount } = renderHook(() =>
      useReviewStart({
        store,
        startAt,
        sourceFileId: FILE_ID,
        setActiveFileId: vi.fn(),
        showViewer: vi.fn(),
        fonts: NO_FONT_EMBEDDING,
      }),
    );

    expect(store.document?.markedTagged()).toBe(true);
    expect(store.getState().dirty).toBe(true);
    expect(session.save).not.toHaveBeenCalled();
    unmount();
    clearEditorSession(session);
    store.dispose();
  });

  it("sets structure tab order as an unsaved edit", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    const startAt: ReviewModeState["startAt"] = {
      fileId: FILE_ID,
      pageIndex: 0,
      target: "tabOrder",
    };

    const { unmount } = renderHook(() =>
      useReviewStart({
        store,
        startAt,
        sourceFileId: FILE_ID,
        setActiveFileId: vi.fn(),
        showViewer: vi.fn(),
        fonts: NO_FONT_EMBEDDING,
      }),
    );

    expect(store.document?.tabOrderFollowsStructure()).toBe(true);
    expect(store.getState().dirty).toBe(true);
    expect(session.save).not.toHaveBeenCalled();
    act(() => store.undo());
    expect(store.document?.tabOrderFollowsStructure()).toBe(false);
    unmount();
    clearEditorSession(session);
    store.dispose();
  });
});

describe("where a review opens", () => {
  it("opens the file alone in the viewer for a request with no target", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    const startAt: ReviewModeState["startAt"] = {
      fileId: FILE_ID,
      pageIndex: 0,
      target: null,
    };
    reviewMode.set({ reviewing: true, startAt });
    const showViewer = vi.fn();

    const { rerender, unmount } = renderHook(() =>
      useReviewStart({
        store,
        startAt,
        sourceFileId: FILE_ID,
        setActiveFileId: vi.fn(),
        showViewer,
        fonts: NO_FONT_EMBEDDING,
      }),
    );
    rerender();

    expect(showViewer).toHaveBeenCalledTimes(1);
    expect(reviewMode.get().startAt).toBeNull();
    expect(reviewMode.get().editingReadingOrder).toBe(false);
    expect(store.getState().dirty).toBe(false);
    unmount();
    clearEditorSession(session);
    store.dispose();
  });

  it("opens the reading order of a file whose tags can be ordered", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    const startAt: ReviewModeState["startAt"] = {
      fileId: FILE_ID,
      pageIndex: 0,
      target: "readingOrder",
    };
    reviewMode.set({ reviewing: true, startAt });

    const { unmount } = renderHook(() =>
      useReviewStart({
        store,
        startAt,
        sourceFileId: FILE_ID,
        setActiveFileId: vi.fn(),
        showViewer: vi.fn(),
        fonts: NO_FONT_EMBEDDING,
      }),
    );

    expect(reviewMode.get().editingReadingOrder).toBe(true);
    expect(reviewMode.get().startAt).toBeNull();
    unmount();
    clearEditorSession(session);
    store.dispose();
  });

  it("auto-tags only once the report has said whether to embed fonts, embedding first", async () => {
    const store = await openStore();
    const session = fakeSession();
    setEditorSession(session);
    const asked: ReviewModeState["startAt"] = {
      fileId: FILE_ID,
      pageIndex: 0,
      target: "untagged",
      autoTag: true,
    };
    reviewMode.set({ reviewing: true, startAt: asked });
    const embedFirst = vi.fn(async () => false);

    const { rerender, unmount } = renderHook(
      ({ startAt }: { startAt: ReviewModeState["startAt"] }) =>
        useReviewStart({
          store,
          startAt,
          sourceFileId: FILE_ID,
          setActiveFileId: vi.fn(),
          showViewer: vi.fn(),
          fonts: { available: true, embedFirst },
        }),
      { initialProps: { startAt: asked } },
    );

    expect(reviewMode.get().startAt).toBe(asked);
    expect(embedFirst).not.toHaveBeenCalled();

    const answered = { ...asked, embedFonts: true };
    reviewMode.set({ startAt: answered });
    rerender({ startAt: answered });

    expect(embedFirst).toHaveBeenCalledTimes(1);
    expect(reviewMode.get().startAt).toBeNull();
    // Declined: nothing is tagged once the answer has landed.
    await act(async () => {
      await embedFirst.mock.results[0]?.value;
    });
    expect(store.getState().dirty).toBe(false);
    unmount();
    clearEditorSession(session);
    store.dispose();
  });
});
