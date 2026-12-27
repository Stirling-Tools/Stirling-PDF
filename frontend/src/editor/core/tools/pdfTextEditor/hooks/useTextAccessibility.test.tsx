// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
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
import { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import {
  ensureAllPagesRead,
  ensurePageRead,
} from "@editor/tools/pdfTextEditor/hooks/useDocumentLoader";
import { SetCaptionCommand } from "@editor/tools/pdfTextEditor/commands/SetCaptionCommand";
import { useCaptionLink } from "@editor/tools/pdfTextEditor/hooks/useCaptionLink";
import { useContentsAccessibility } from "@editor/tools/pdfTextEditor/hooks/useContentsAccessibility";
import { useListAccessibility } from "@editor/tools/pdfTextEditor/hooks/useListAccessibility";
import {
  setTextTagCommand,
  useTextAccessibility,
} from "@editor/tools/pdfTextEditor/hooks/useTextAccessibility";
import { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";
import {
  innerTags,
  textTag,
} from "@editor/tools/pdfTextEditor/util/textAccessibility";
import {
  buildClassicPdf,
  contentsPdf,
  figureAndTablePdf,
  fileListPdf,
  listPdf,
  singleContentPdf,
  streamBody,
  taggedPagePdf,
} from "@editor/tools/pdfTextEditor/__tests__/pdfFixtures";

/** Three untagged pages, each with the same footer. */
function footedPdf(): Uint8Array {
  const pages = [10, 12, 14];
  return buildClassicPdf(
    [
      { num: 1, body: "<< /Type /Catalog /Pages 2 0 R >>" },
      {
        num: 2,
        body: `<< /Type /Pages /Kids [${pages.map((p) => `${p} 0 R`).join(" ")}] /Count 3 >>`,
      },
      {
        num: 3,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      ...pages.flatMap((page, i) => [
        {
          num: page,
          body:
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${page + 1} 0 R ` +
            "/Resources << /Font << /F1 3 0 R >> >> >>",
        },
        {
          num: page + 1,
          body: streamBody(
            "",
            `BT /F1 10 Tf 72 400 Td (Body ${i}) Tj ET\n` +
              "BT /F1 10 Tf 72 40 Td (Confidential) Tj ET",
          ),
        },
      ]),
    ],
    1,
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

describe("useTextAccessibility other pages", () => {
  it("offers a footer's matches on other pages, and gives them its kind", async () => {
    const store = new EditorStore();
    const doc = await EditorDocument.open(footedPdf());
    await store.setDocument(doc);
    store.publishPages(
      [0, 1, 2].map((pageIndex): PageSnapshot => {
        const page = doc.page(pageIndex);
        return {
          pageIndex,
          width: page.width,
          height: page.height,
          dirty: false,
          revision: 0,
          runs: [],
          images: [],
          shapes: [],
          display: page.display.toData(),
        };
      }),
    );
    ensurePageRead(store, 0);
    const footer = store
      .getState()
      .pages[0].runs.find((r) => r.text.includes("Confidential"))!;
    store.dispatch(
      setTextTagCommand(doc, [{ run: footer, tag: textTag(doc, footer) }], {
        artifact: "Footer",
      })!,
    );
    store.selection.selectOne(footer.id);
    ensureAllPagesRead(store);

    const { result, rerender } = renderHook(() =>
      useTextAccessibility(store, store.getState(), store.selection.value),
    );
    expect(result.current.otherPages?.pages).toBe(2);
    act(() => result.current.otherPages!.onApply());
    rerender();
    expect(result.current.otherPages).toBeNull();
    const kinds = store
      .getState()
      .pages.flatMap((page) => page.runs)
      .filter((r) => r.text.includes("Confidential"))
      .map((r) => r.furniture);
    expect(kinds).toEqual(["Footer", "Footer", "Footer"]);
    store.dispose();
  });
});

/** A formula drawn as two lines of text, one element over both, then a paragraph. */
function formulaPdf(): Uint8Array {
  return buildClassicPdf(
    [
      {
        num: 1,
        body: "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 6 0 R /MarkInfo << /Marked true >> >>",
      },
      { num: 2, body: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>" },
      {
        num: 3,
        body:
          "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /StructParents 0 " +
          "/Resources << /Font << /F1 5 0 R >> >> >>",
      },
      {
        num: 4,
        body: streamBody(
          "",
          "/Formula <</MCID 0>> BDC BT /F1 12 Tf 72 700 Td (a = b) Tj ET EMC\n" +
            "/Formula <</MCID 1>> BDC BT /F1 12 Tf 72 600 Td (c = d) Tj ET EMC\n" +
            "/P <</MCID 2>> BDC BT /F1 12 Tf 72 500 Td (Where a is) Tj ET EMC\n",
        ),
      },
      {
        num: 5,
        body: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      },
      {
        num: 6,
        body: "<< /Type /StructTreeRoot /K 7 0 R /ParentTree 10 0 R /ParentTreeNextKey 1 >>",
      },
      {
        num: 7,
        body: "<< /Type /StructElem /S /Document /P 6 0 R /K [8 0 R 9 0 R] >>",
      },
      {
        num: 8,
        body: "<< /Type /StructElem /S /Formula /P 7 0 R /Pg 3 0 R /K [0 1] >>",
      },
      {
        num: 9,
        body: "<< /Type /StructElem /S /P /P 7 0 R /Pg 3 0 R /K 2 >>",
      },
      { num: 10, body: "<< /Nums [0 [8 0 R 8 0 R 9 0 R]] >>" },
    ],
    1,
  );
}

describe("useTextAccessibility description", () => {
  it("describes a formula selected across its runs, and nothing mixed with other text", async () => {
    const store = new EditorStore();
    const doc = await EditorDocument.open(formulaPdf());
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
      },
    ]);
    ensurePageRead(store, 0);
    const runs = store.getState().pages[0].runs;
    const idOf = (text: string) => runs.find((r) => r.text.includes(text))!.id;
    const render = () =>
      renderHook(() =>
        useTextAccessibility(store, store.getState(), store.selection.value),
      );

    store.selection.selectOne(idOf("a = b"));
    store.selection.toggle(idOf("c = d"));
    const { result, rerender } = render();
    expect(result.current.description).toMatchObject({
      type: "Formula",
      description: null,
    });
    act(() => result.current.description!.onSet("a equals b, c equals d"));
    rerender();
    expect(result.current.description?.description).toBe(
      "a equals b, c equals d",
    );

    store.selection.toggle(idOf("Where a is"));
    expect(render().result.current.description).toBeNull();
    store.dispose();
  });
});

/** One page of `bytes` in a store, with ways to select its runs by their text and render the hook. */
/** Stores openPage made, disposed after each test, even one that fails. */
const openStores: EditorStore[] = [];

afterEach(() => {
  while (openStores.length) openStores.pop()!.dispose();
});

async function openPage(bytes: Uint8Array) {
  const store = new EditorStore();
  openStores.push(store);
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
    },
  ]);
  ensurePageRead(store, 0);
  const runWith = (text: string) =>
    store.getState().pages[0].runs.find((r) => r.text.includes(text))!;
  const select = (...texts: string[]) => {
    store.selection.selectMany(texts.map((text) => runWith(text).id));
    return texts.map(runWith);
  };
  const render = () =>
    renderHook(() =>
      useTextAccessibility(store, store.getState(), store.selection.value),
    );
  const renderContents = () =>
    renderHook(() =>
      useContentsAccessibility(store, store.getState(), store.selection.value),
    );
  const renderList = () =>
    renderHook(() =>
      useListAccessibility(store, store.getState(), store.selection.value),
    );
  return { store, doc, select, render, renderContents, renderList };
}

describe("useTextAccessibility captions", () => {
  it("makes untagged text under a table its caption in one undo step", async () => {
    const { store, doc, select, render } = await openPage(figureAndTablePdf());
    const [run] = select("Source:");
    const { result } = render();
    expect(result.current.canCaption).toBe(true);

    act(() => result.current.setTag("Caption"));
    const mcid = doc.page(0).findRun(run.id)!.snapshot().mcid!;
    expect(doc.structure(0).block(mcid)!.type).toBe("Caption");
    expect(doc.captionOf(0, mcid)).toMatchObject({ first: false });

    act(() => store.undo());
    expect(doc.page(0).findRun(run.id)!.snapshot().mcid).toBeUndefined();
    expect(doc.structureEdits()).toEqual([]);
  });

  it("offers no caption for text far from any figure or table", async () => {
    const { select, render } = await openPage(figureAndTablePdf());
    select("Our logo");
    expect(render().result.current.canCaption).toBe(false);
  });
});

describe("useCaptionLink", () => {
  it("goes from a caption to its table, and from the table to its caption", async () => {
    const { store, select } = await openPage(figureAndTablePdf());
    const renderLink = () =>
      renderHook(() =>
        useCaptionLink(store, store.getState(), store.selection.value),
      );
    const [title] = select("Table 1.");
    act(() =>
      store.dispatch(
        new SetCaptionCommand({
          pageIndex: 0,
          runId: title.id,
          holder: {
            pageIndex: 0,
            mcid: select("South")[0].mcid!,
            first: true,
          },
        }),
      ),
    );
    select("Table 1.");
    const toTable = renderLink().result.current;
    expect(toTable?.to).toBe("table");
    act(() => toTable!.onGo());
    const cell = store.selection.value.runIds[0];
    expect(cell).not.toBe(title.id);

    const toCaption = renderLink().result.current;
    expect(toCaption?.to).toBe("caption");
    act(() => toCaption!.onGo());
    expect(store.selection.value.runIds).toEqual([title.id]);
  });

  it("offers nothing for text that is neither a caption nor captioned", async () => {
    const { store, select } = await openPage(figureAndTablePdf());
    select("Source:");
    const { result } = renderHook(() =>
      useCaptionLink(store, store.getState(), store.selection.value),
    );
    expect(result.current).toBeNull();
  });
});

describe("useContentsAccessibility", () => {
  it("tags lines laid out as a table of contents as one in one undo step, and untags it", async () => {
    const { store, doc, select, renderContents } =
      await openPage(contentsPdf());
    const [methods] = select("Methods");
    const { result, rerender } = renderContents();
    expect(result.current).toMatchObject({ kind: "untagged", entries: 4 });

    act(() => {
      if (result.current?.kind === "untagged") result.current.onTag();
    });
    const appendix = doc.page(0).runs.find((r) => r.text.includes("Appendix"))!;
    const group = doc.groupOf(0, methods.mcid!);
    expect(group).toMatchObject({ type: "TOC", size: 4 });
    expect(doc.groupOf(0, appendix.snapshot().mcid!)).toEqual(group);
    rerender();
    expect(result.current).toMatchObject({ kind: "tagged", entries: 4 });

    act(() => {
      if (result.current?.kind === "tagged") result.current.onUntag();
    });
    expect(doc.groupOf(0, methods.mcid!)).toBeNull();
    act(() => store.undo());
    expect(doc.groupOf(0, methods.mcid!)).toMatchObject({ size: 4 });
    act(() => store.undo());
    expect(doc.structureEdits()).toEqual([]);
  });

  it("offers nothing when an entry's block holds other text", async () => {
    const line = (mcid: number, y: number, words: string) =>
      `/P <</MCID ${mcid}>> BDC BT /F1 12 Tf 72 ${y} Td (${words}) Tj ET EMC\n`;
    const { select, renderContents } = await openPage(
      taggedPagePdf(
        line(0, 700, "Intro ........ 1") +
          line(1, 680, "Close ........ 9") +
          line(2, 400, "Body text that shares the first paragraph."),
        [
          {
            num: 9,
            body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K [0 2] >>",
          },
          {
            num: 10,
            body: "<< /Type /StructElem /S /P /P 8 0 R /Pg 3 0 R /K 1 >>",
          },
        ],
        [9, 10],
        [9, 10, 9],
      ),
    );
    select("Close");
    expect(renderContents().result.current).toBeNull();
  });

  it("offers nothing for text not laid out as a table of contents", async () => {
    const { select, renderContents } = await openPage(contentsPdf());
    select("This report");
    expect(renderContents().result.current).toBeNull();
  });

  it("takes an entry out of its table of contents when given another type", async () => {
    const { store, doc, select, render, renderContents } =
      await openPage(contentsPdf());
    const [introduction, methods] = select("Introduction", "Methods");
    const contents = renderContents().result.current;
    act(() => {
      if (contents?.kind === "untagged") contents.onTag();
    });
    select("Methods");
    const text = render().result.current;
    act(() => text.setTag("P"));
    expect(doc.groupOf(0, methods.mcid!)).toBeNull();
    expect(doc.groupOf(0, introduction.mcid!)).not.toBeNull();
    act(() => store.undo());
    expect(doc.groupOf(0, methods.mcid!)).not.toBeNull();
  });

  it("tags untagged lines in one marked-content sequence as one entry", async () => {
    const { doc, select, renderContents } = await openPage(
      singleContentPdf(
        "/P <</MCID 7>> BDC BT /F1 12 Tf 72 700 Td (One .... 1) Tj ET\n" +
          "BT /F1 12 Tf 72 400 Td (Two .... 2) Tj ET EMC\n" +
          "BT /F1 12 Tf 72 200 Td (Three .... 3) Tj ET",
      ),
    );
    const [one, two, three] = select("One", "Two", "Three");
    const control = renderContents().result.current;
    act(() => {
      if (control?.kind === "untagged") control.onTag();
    });
    const groupOf = (run: { id: string }) => {
      const mcid = doc.page(0).findRun(run.id)!.snapshot().mcid;
      return mcid === undefined ? null : doc.groupOf(0, mcid);
    };
    expect(groupOf(one)).not.toBeNull();
    expect(groupOf(two)).toEqual(groupOf(one));
    expect(groupOf(three)).toEqual(groupOf(one));
  });
});

describe("useListAccessibility", () => {
  /** The run's group and the types of its inner tags, as the document has them now. */
  function itemState(doc: EditorDocument, id: string) {
    const run = doc.page(0).findRun(id)!.snapshot();
    return {
      group: run.mcid === undefined ? null : doc.groupOf(0, run.mcid),
      inner: innerTags(doc, run).map((tag) => tag.role.type),
    };
  }

  it("tags lines laid out as a list as one in one undo step, and untags it, labels and all", async () => {
    const { store, doc, select, renderList } = await openPage(listPdf());
    const [pears] = select("Pears");
    const { result, rerender } = renderList();
    expect(result.current).toMatchObject({ kind: "untagged", items: 6 });

    act(() => {
      if (result.current?.kind === "untagged") result.current.onTag();
    });
    expect(itemState(doc, pears.id)).toMatchObject({
      group: { type: "L", size: 6 },
      inner: ["Lbl"],
    });
    rerender();
    expect(result.current).toMatchObject({ kind: "tagged", items: 6 });

    act(() => {
      if (result.current?.kind === "tagged") result.current.onUntag?.();
    });
    expect(itemState(doc, pears.id)).toEqual({ group: null, inner: [] });
    act(() => store.undo());
    expect(itemState(doc, pears.id)).toMatchObject({ inner: ["Lbl"] });
    act(() => store.undo());
    expect(doc.structureEdits()).toEqual([]);
  });

  it("offers nothing for text not laid out as a list", async () => {
    const { select, renderList } = await openPage(listPdf());
    select("That is all");
    expect(renderList().result.current).toBeNull();
  });

  it("untags the file's list, and puts it back", async () => {
    const { doc, select, renderList } = await openPage(fileListPdf());
    select("Green");
    const { result, rerender } = renderList();
    expect(result.current).toMatchObject({ kind: "tagged", items: 4 });

    act(() => {
      if (result.current?.kind === "tagged") result.current.onUntag?.();
    });
    rerender();
    expect(result.current).toMatchObject({ kind: "untagged", items: 4 });
    expect(doc.structureEdits()).toHaveLength(1);

    act(() => {
      if (result.current?.kind === "untagged") result.current.onTag();
    });
    rerender();
    expect(result.current).toMatchObject({ kind: "tagged", items: 4 });
    expect(doc.structureEdits()).toEqual([]);
  });

  it("takes an item out of its list, and its label off, when given another type", async () => {
    const { store, doc, select, render, renderList } =
      await openPage(listPdf());
    const [apples, pears] = select("Apples", "Pears");
    const list = renderList().result.current;
    act(() => {
      if (list?.kind === "untagged") list.onTag();
    });
    select("Pears");
    const text = render().result.current;
    act(() => text.setTag("P"));
    expect(itemState(doc, pears.id)).toEqual({ group: null, inner: [] });
    expect(itemState(doc, apples.id).group).not.toBeNull();
    act(() => store.undo());
    expect(itemState(doc, pears.id)).toMatchObject({
      group: { type: "L" },
      inner: ["Lbl"],
    });
  });
});
