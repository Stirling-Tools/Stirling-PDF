// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useDocumentFontCompletion } from "@editor/tools/pdfTextEditor/hooks/useDocumentFontCompletion";
import {
  fontCanBeCompleted,
  setClosestFont,
} from "@editor/tools/pdfTextEditor/util/documentFontCompletion";
import { matchableSample } from "@editor/tools/pdfTextEditor/util/matchableSample";
import { rankFacesForDrawnText } from "@editor/tools/pdfTextEditor/commands/scanTextEdit";
import { fitInSlices } from "@editor/tools/pdfTextEditor/commands/scanFitSlices";
import {
  loadBundledScanFaces,
  loadScriptScanFaces,
  scanScriptsOf,
} from "@editor/tools/pdfTextEditor/util/scanFontLibrary";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";

vi.mock("@editor/tools/pdfTextEditor/util/documentFontCompletion", () => ({
  fontCanBeCompleted: vi.fn(() => true),
  fontCompletionFor: () => null,
  fontCompletionsGeneration: () => 0,
  lookalikeFamilyFor: () => Promise.resolve(null),
  originalFontLookedUp: () => true,
  resolveOriginalFonts: vi.fn(() => Promise.resolve()),
  setClosestFont: vi.fn(),
  subscribeFontCompletions: () => () => {},
}));

vi.mock("@editor/tools/pdfTextEditor/util/externalFonts", () => ({
  loadedExternalFonts: () => null,
  subscribeExternalFonts: () => () => {},
}));

vi.mock("@editor/tools/pdfTextEditor/util/localFonts", () => ({
  listLocalFontsIfGranted: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@editor/tools/pdfTextEditor/util/fontFamily", () => ({
  isDocumentFontId: () => true,
}));

vi.mock("@editor/tools/pdfTextEditor/util/matchableSample", () => ({
  matchableSample: vi.fn(),
}));

vi.mock("@editor/tools/pdfTextEditor/commands/scanTextEdit", () => ({
  isScanRun: () => false,
  rankFacesForDrawnText: vi.fn(),
}));

vi.mock("@editor/tools/pdfTextEditor/commands/scanFitSlices", () => ({
  fitInSlices: vi.fn(),
}));

vi.mock(
  "@editor/tools/pdfTextEditor/util/scanFontLibrary",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    loadBundledScanFaces: vi.fn(() => Promise.resolve()),
    loadDeviceScanFacesIfAllowed: vi.fn(() => Promise.resolve()),
    loadScriptScanFaces: vi.fn(() => Promise.resolve()),
  }),
);

const FONT = "F1";

function pagesOf(count: number): EditorViewState["pages"] {
  return Array.from({ length: count }, (_, pageIndex) => ({
    pageIndex,
    runs: [{ id: `r${pageIndex}`, fontId: FONT, text: "Invoice total" }],
  })) as unknown as EditorViewState["pages"];
}

function setup(pageCount: number) {
  let loaded = pageCount;
  const doc = {
    module: {},
    loadedPages: () =>
      Array.from({ length: loaded }, (_, index) => ({ index, runs: [] })),
  } as unknown as EditorDocument;
  const store = { document: doc } as unknown as EditorStore;
  const selection = { runIds: [] };
  const view = renderHook(
    ({ pages }) =>
      useDocumentFontCompletion(
        store,
        { pages } as EditorViewState,
        selection as never,
        null,
      ),
    { initialProps: { pages: pagesOf(pageCount) } },
  );
  return {
    edit: () => view.rerender({ pages: pagesOf(loaded) }),
    loadPage: () => {
      loaded++;
      view.rerender({ pages: pagesOf(loaded) });
    },
  };
}

function docWithOnePage(name = "first"): EditorDocument {
  return {
    module: { name },
    loadedPages: () => [{ index: 0, runs: [] }],
  } as unknown as EditorDocument;
}

function setupWithFonts(fontIds: string[]) {
  const doc = docWithOnePage();
  const holder = { document: doc };
  const store = holder as unknown as EditorStore;
  const pagesFor = (ids: string[]) =>
    [
      {
        pageIndex: 0,
        runs: ids.map((fontId) => ({ id: fontId, fontId, text: "Invoice" })),
      },
    ] as unknown as EditorViewState["pages"];
  const view = renderHook(
    ({ pages }) =>
      useDocumentFontCompletion(
        store,
        { pages } as EditorViewState,
        { runIds: [] } as never,
        null,
      ),
    { initialProps: { pages: pagesFor(fontIds) } },
  );
  return {
    doc,
    replaceDocument: (next: EditorDocument) => {
      holder.document = next;
    },
    showFonts: (ids: string[]) => view.rerender({ pages: pagesFor(ids) }),
  };
}

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

function sampleWith(text: string) {
  return {
    page: { index: 0 },
    captured: {},
    text,
  } as unknown as ReturnType<typeof matchableSample>;
}

beforeEach(() => {
  vi.mocked(matchableSample).mockReset();
  vi.mocked(rankFacesForDrawnText).mockReset();
  vi.mocked(setClosestFont).mockReset();
  vi.mocked(loadScriptScanFaces).mockClear();
  vi.mocked(fontCanBeCompleted).mockClear();
  vi.mocked(fitInSlices).mockReset();
  vi.mocked(fitInSlices).mockImplementation(async (fit) => fit());
  vi.mocked(rankFacesForDrawnText).mockReturnValue([
    { style: { family: "Noto Sans JP" } },
  ] as never);
});

describe("useDocumentFontCompletion", () => {
  test("matches a font once a later page gives it a usable sample", async () => {
    vi.mocked(matchableSample).mockReturnValue(null);
    const { loadPage } = setup(1);
    await waitFor(() => expect(matchableSample).toHaveBeenCalled());
    expect(setClosestFont).not.toHaveBeenCalled();

    vi.mocked(matchableSample).mockReturnValue(sampleWith("Invoice total"));
    loadPage();
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith(FONT, "Noto Sans JP"),
    );
  });

  test("samples an unsampled font again only when more pages load", async () => {
    vi.mocked(matchableSample).mockReturnValue(null);
    const { edit, loadPage } = setup(1);
    await waitFor(() => expect(matchableSample).toHaveBeenCalledTimes(1));
    edit();
    vi.mocked(matchableSample).mockReturnValue(sampleWith("Invoice total"));
    loadPage();
    await waitFor(() => expect(setClosestFont).toHaveBeenCalled());
    expect(matchableSample).toHaveBeenCalledTimes(2);
  });

  test("loads the server faces for the sample's script before ranking", async () => {
    const text = "請求書 お支払い ください";
    vi.mocked(matchableSample).mockReturnValue(sampleWith(text));
    let scriptsLoaded = false;
    vi.mocked(loadScriptScanFaces).mockImplementation(async () => {
      scriptsLoaded = true;
    });
    let loadedBeforeRanking = false;
    vi.mocked(rankFacesForDrawnText).mockImplementation(() => {
      loadedBeforeRanking = scriptsLoaded;
      return [{ style: { family: "Noto Sans JP" } }] as never;
    });
    setup(1);
    await waitFor(() => expect(setClosestFont).toHaveBeenCalled());
    expect(loadScriptScanFaces).toHaveBeenCalledWith(scanScriptsOf(text));
    expect(scanScriptsOf(text).length).toBeGreaterThan(0);
    expect(loadedBeforeRanking).toBe(true);
  });

  test("keeps a font whose name holds a line break as one font", async () => {
    vi.mocked(matchableSample).mockReturnValue(sampleWith("Invoice total"));
    const fontId = "pdf:11:Acme\npdf:99:Other";
    setupWithFonts([fontId]);
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith(fontId, "Noto Sans JP"),
    );
    const asked = vi.mocked(fontCanBeCompleted).mock.calls.map(([, id]) => id);
    expect(new Set(asked)).toEqual(new Set([fontId]));
  });

  test("matches a font again when a matcher stopped before ranking lets it go", async () => {
    vi.mocked(matchableSample).mockReturnValue(sampleWith("Invoice total"));
    const held = deferred();
    vi.mocked(loadScriptScanFaces).mockImplementationOnce(() => held.promise);
    const { showFonts } = setupWithFonts([FONT]);
    await waitFor(() => expect(loadScriptScanFaces).toHaveBeenCalled());
    showFonts([FONT, "F2"]);
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith("F2", "Noto Sans JP"),
    );
    held.resolve();
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith(FONT, "Noto Sans JP"),
    );
  });

  test("matches a font again when a matcher stopped mid-ranking lets it go", async () => {
    vi.mocked(matchableSample).mockReturnValue(sampleWith("Invoice total"));
    const held = deferred();
    vi.mocked(fitInSlices).mockImplementationOnce(async (fit, live) => {
      await held.promise;
      return live() ? fit() : null;
    });
    const { showFonts } = setupWithFonts([FONT]);
    await waitFor(() => expect(fitInSlices).toHaveBeenCalled());
    showFonts([FONT, "F2"]);
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith("F2", "Noto Sans JP"),
    );
    held.resolve();
    await waitFor(() =>
      expect(setClosestFont).toHaveBeenCalledWith(FONT, "Noto Sans JP"),
    );
  });

  test("reads no font of a document that a newer one replaced while the matcher waited", async () => {
    vi.mocked(matchableSample).mockReturnValue(null);
    const held = deferred();
    vi.mocked(loadBundledScanFaces).mockImplementationOnce(() => held.promise);
    const { doc, replaceDocument, showFonts } = setupWithFonts([FONT]);
    await waitFor(() => expect(loadBundledScanFaces).toHaveBeenCalled());

    const next = docWithOnePage("second");
    replaceDocument(next);
    await act(async () => held.resolve());
    showFonts(["F2"]);
    await waitFor(() =>
      expect(fontCanBeCompleted).toHaveBeenCalledWith(next.module, "F2"),
    );
    expect(fontCanBeCompleted).not.toHaveBeenCalledWith(
      doc.module,
      expect.anything(),
    );
  });
});
