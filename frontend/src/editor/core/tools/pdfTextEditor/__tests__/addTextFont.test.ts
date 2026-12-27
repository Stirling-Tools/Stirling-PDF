// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import path from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@editor/services/apiClient", () => ({ default: { get } }));

import { RolledBackError } from "@editor/tools/pdfTextEditor/commands/Command";
import { SetColourCommand } from "@editor/tools/pdfTextEditor/commands/SetColourCommand";
import { SetFontSizeCommand } from "@editor/tools/pdfTextEditor/commands/SetFontSizeCommand";
import type { FontPickFailure } from "@editor/tools/pdfTextEditor/hooks/useSelectionActions";
import { useSelectionActions } from "@editor/tools/pdfTextEditor/hooks/useSelectionActions";
import { useToolbarController } from "@editor/tools/pdfTextEditor/hooks/useToolbarController";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  clearEditorSession,
  setEditorSession,
  type EditorSession,
} from "@editor/tools/pdfTextEditor/store/EditorSession";
import { pageViewHandlers } from "@editor/tools/pdfTextEditor/util/pageViewHandlers";
import { isDocumentFontId } from "@editor/tools/pdfTextEditor/util/fontFamily";
import {
  bodyTextStyle,
  newTextFill,
  newTextFontWarning,
  newTextStyle,
  rememberNewTextFamily,
} from "@editor/tools/pdfTextEditor/util/newTextStyle";
import {
  editorStores,
  servePdfiumWasm,
} from "@editor/tools/pdfTextEditor/__tests__/editorStores";
import {
  embeddedFontPdf,
  namedFontPdf,
  NONSYMBOLIC,
  SERIF,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";
import { FONT_DIR } from "@editor/tools/pdfTextEditor/__tests__/scanFixtures";

servePdfiumWasm();
const { fixture, storeWith } = editorStores();
const sessions: EditorSession[] = [];

beforeAll(() => {
  get.mockRejectedValue(new Error("no server fonts"));
});

afterEach(() => {
  for (const session of sessions.splice(0)) clearEditorSession(session);
});

const noop = () => {};

/** The session PdfTextEditor provides, minus its toast: warnings, and the fonts new boxes are redrawn in, land in the returned lists. */
function sessionFor(store: EditorStore) {
  const { result } = renderHook(() => useSelectionActions(store));
  const warned: FontPickFailure[] = [];
  const redraws: string[] = [];
  const session: EditorSession = {
    fileName: null,
    save: noop,
    download: noop,
    pickImage: noop,
    insertImage: noop,
    revealPage: noop,
    mergeSelection: noop,
    ungroupSelection: noop,
    applyNewTextFont: async (family, familyPicked, onRecorded) => {
      redraws.push(family);
      const failure = newTextFontWarning(
        await result.current.changeFontFamily(family, onRecorded),
        familyPicked,
      );
      if (failure) warned.push(failure);
    },
  };
  sessions.push(session);
  setEditorSession(session);
  return { warned, redraws };
}

function addTextAt(store: EditorStore, x: number, y: number) {
  store.setMode("addText");
  act(() => pageViewHandlers(store).onPageClick(0, x, y));
}

function newBox(store: EditorStore) {
  return store.document!.page(0).runs.find((run) => run.text === "New text");
}

test("Add text draws the box in the body font the PDF embeds, and one undo takes both back", async () => {
  const font = await readFile(
    path.join(FONT_DIR, "LiberationSerif-Regular.ttf"),
  );
  const store = await storeWith(
    embeddedFontPdf(new Uint8Array(font), "LiberationSerif"),
  );
  const { warned } = sessionFor(store);
  const doc = store.document!;
  const body = bodyTextStyle(doc, doc.page(0))!;
  expect(isDocumentFontId(body.family)).toBe(true);
  const steps = store.history.size().undo;

  addTextAt(store, 300, 100);

  await vi.waitFor(() => expect(newBox(store)?.fontId).toBe(body.family));
  expect(newBox(store)?.fontSize).toBe(body.size);
  expect(store.history.size().undo).toBe(steps + 1);
  expect(warned).toEqual([]);

  act(() => store.undo());

  expect(newBox(store)).toBeUndefined();
  expect(store.history.size().undo).toBe(steps);
});

// PDFium finds character codes for a font the PDF does not embed only for some
// letters the page already draws, so a redraw in it is refused on these pages.
test.each(["signed-sample.pdf", "cropbox-control.pdf"])(
  "Add text on %s, whose body font is not embedded, needs no font change and gives no warning",
  async (name) => {
    const store = await fixture(name);
    const { warned, redraws } = sessionFor(store);

    addTextAt(store, 200, 60);

    expect(newBox(store)?.fontId).toBe("base14:Helvetica");
    expect(redraws).toEqual([]);
    expect(warned).toEqual([]);
  },
);

test.each([
  ["Baskerville", SERIF | NONSYMBOLIC, "Times-Roman"],
  ["Avenir-Roman", NONSYMBOLIC, "Helvetica"],
])(
  "Add text beside %s, not embedded and declared with flags %i, starts in %s",
  async (baseFont, flags, standard) => {
    const store = await storeWith(namedFontPdf(baseFont, flags));
    const { warned, redraws } = sessionFor(store);

    addTextAt(store, 200, 60);

    expect(newBox(store)?.fontId).toBe(`base14:${standard}`);
    expect(redraws).toEqual([]);
    expect(warned).toEqual([]);
  },
);

test("a picked font refused for the new box leaves it in the standard font, with a warning", async () => {
  const store = await fixture("paragraph-sample.pdf");
  const { warned } = sessionFor(store);
  rememberNewTextFamily(store.document, "No Such Family");
  const steps = store.history.size().undo;

  addTextAt(store, 300, 100);

  await vi.waitFor(() => expect(warned).toHaveLength(1));
  expect(newBox(store)?.fontId).toBe("base14:Helvetica");
  expect(store.history.size().undo).toBe(steps + 1);
});

function toolbarFor(store: EditorStore) {
  const { result } = renderHook(() =>
    useToolbarController(store, store.getState(), store.selection.value),
  );
  return result;
}

async function selectedBody(name: string) {
  const store = await fixture(name);
  const run = store
    .document!.page(0)
    .runs.find((r) => r.text.startsWith("First line"))!;
  act(() => store.selection.selectOne(run.id));
  return store;
}

test("the toolbar remembers a font that applied, not one that was refused", async () => {
  const store = await selectedBody("paragraph-sample.pdf");
  const doc = store.document!;
  const toolbar = toolbarFor(store);

  await act(() => toolbar.current.onChangeFontFamily("No Such Family"));
  expect(newTextStyle(doc, doc.page(0)).family).not.toBe("No Such Family");

  await act(() => toolbar.current.onChangeFontFamily("Times-Roman"));
  expect(newTextStyle(doc, doc.page(0)).family).toBe("Times-Roman");
});

test("the toolbar remembers a font picked for part of a box", async () => {
  const store = await selectedBody("paragraph-sample.pdf");
  const doc = store.document!;
  const [runId] = store.selection.value.runIds;
  act(() => store.selection.setTextRange(runId, { start: 0, end: 5 }));
  const toolbar = toolbarFor(store);

  await act(() => toolbar.current.onChangeFontFamily("Courier"));

  expect(newTextStyle(doc, doc.page(0)).family).toBe("Courier");
});

test("the toolbar does not remember a font that changed no text", async () => {
  const store = await selectedBody("paragraph-sample.pdf");
  const doc = store.document!;
  const toolbar = toolbarFor(store);
  act(() => store.selection.clear());

  await act(() => toolbar.current.onChangeFontFamily("Courier"));

  expect(newTextStyle(doc, doc.page(0)).family).toBe("Helvetica");
});

test("the toolbar remembers a size and colour only once they applied", async () => {
  const store = await selectedBody("paragraph-sample.pdf");
  const doc = store.document!;
  const toolbar = toolbarFor(store);

  act(() => store.selection.clear());
  await act(() => toolbar.current.onChangeFontSize(30));
  await act(() => toolbar.current.onChangeFill("#cc0000"));
  expect(newTextStyle(doc, doc.page(0)).size).not.toBe(30);
  expect(newTextFill(doc)).toEqual({ r: 0, g: 0, b: 0, a: 255 });

  const run = doc.page(0).runs.find((r) => r.text.startsWith("First line"))!;
  act(() => store.selection.selectOne(run.id));
  await act(() => toolbar.current.onChangeFontSize(20));
  await act(() => toolbar.current.onChangeFill("#cc0000"));
  expect(newTextStyle(doc, doc.page(0)).size).toBe(20);
  expect(newTextFill(doc)).toEqual({ r: 204, g: 0, b: 0, a: 255 });
});

test("the toolbar does not remember a size or colour whose change was taken back", async () => {
  const store = await selectedBody("paragraph-sample.pdf");
  const doc = store.document!;
  const toolbar = toolbarFor(store);
  const refuse = () => {
    throw new RolledBackError(new Error("lifting the form would change it"));
  };
  const size = vi
    .spyOn(SetFontSizeCommand.prototype, "apply")
    .mockImplementation(refuse);
  const colour = vi
    .spyOn(SetColourCommand.prototype, "apply")
    .mockImplementation(refuse);
  try {
    await act(() => toolbar.current.onChangeFontSize(30));
    await act(() => toolbar.current.onChangeFill("#cc0000"));
  } finally {
    size.mockRestore();
    colour.mockRestore();
  }

  expect(store.history.size().undo).toBe(0);
  expect(newTextStyle(doc, doc.page(0)).size).not.toBe(30);
  expect(newTextFill(doc)).toEqual({ r: 0, g: 0, b: 0, a: 255 });
});
