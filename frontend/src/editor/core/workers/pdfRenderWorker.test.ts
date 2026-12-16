import { beforeEach, describe, expect, it, vi } from "vitest";

// The worker's open-document cache is bounded by source bytes, not just by
// document count: WASM memory it grows to is only returned on termination.

const core = vi.hoisted(() => ({
  openMemoryDocument: vi.fn(),
  closeMemoryDocument: vi.fn(),
  renderPageDataUrl: vi.fn(async () => "data:x"),
  renderFirstPage: vi.fn(),
  PdfiumOpenFailure: class extends Error {
    code = 0;
  },
}));

vi.mock("@editor/workers/initWorkerPdfium", () => ({
  initWorkerPdfium: vi.fn(async () => ({})),
}));
vi.mock("@editor/utils/pdfiumRenderCore", () => core);

import type {
  PdfRenderRequest,
  PdfRenderResponse,
} from "@editor/workers/pdfRenderWorker";

type RequestBody = PdfRenderRequest extends infer R
  ? R extends { id: number }
    ? Omit<R, "id">
    : never
  : never;

const MB = 1024 * 1024;
const fakeBlob = (size: number) =>
  ({
    size,
    arrayBuffer: async () => new ArrayBuffer(8),
  }) as unknown as Blob;

let onmessage: ((event: { data: PdfRenderRequest }) => void) | null = null;
let posted: PdfRenderResponse[] = [];
let nextDocPtr = 0;

beforeEach(async () => {
  vi.resetModules();
  core.openMemoryDocument.mockClear();
  core.openMemoryDocument.mockImplementation(() => ({
    docPtr: ++nextDocPtr,
    dataPtr: 0,
  }));
  core.closeMemoryDocument.mockClear();
  core.renderPageDataUrl.mockClear();
  posted = [];
  onmessage = null;
  nextDocPtr = 0;
  vi.stubGlobal("self", {
    set onmessage(handler: typeof onmessage) {
      onmessage = handler;
    },
    get onmessage() {
      return onmessage;
    },
    postMessage: (response: PdfRenderResponse) => posted.push(response),
  });
  await import("@editor/workers/pdfRenderWorker");
});

async function send(body: RequestBody): Promise<PdfRenderResponse> {
  const id = posted.length + 1;
  const before = posted.length;
  const data: PdfRenderRequest = { ...body, id };
  onmessage?.({ data });
  await vi.waitFor(() => expect(posted.length).toBeGreaterThan(before));
  return posted[before];
}

const openDoc = (key: string, size: number) =>
  send({
    type: "pages",
    key,
    source: fakeBlob(size),
    password: "",
    pages: [1],
    scale: 1,
    render: {},
  });

const init = () =>
  send({ type: "init", wasmUrl: "pdfium.wasm", wasmModule: null });

describe("pdf render worker document cache", () => {
  it("evicts the oldest document when the byte budget would be exceeded", async () => {
    await init();
    await openDoc("a", 50 * MB);
    await openDoc("b", 50 * MB);
    await openDoc("c", 50 * MB); // 150 MB > 128 MB: a must be closed

    expect(core.openMemoryDocument).toHaveBeenCalledTimes(3);
    expect(core.closeMemoryDocument).toHaveBeenCalledTimes(1);
    expect(core.closeMemoryDocument.mock.calls[0]).toEqual([
      expect.anything(),
      { docPtr: 1, dataPtr: 0 },
    ]);

    // b is still cached; a was evicted and is reopened on next use.
    await openDoc("b", 50 * MB);
    expect(core.openMemoryDocument).toHaveBeenCalledTimes(3);
    await openDoc("a", 50 * MB);
    expect(core.openMemoryDocument).toHaveBeenCalledTimes(4);
  });

  it("keeps small documents open and reuses them between batches", async () => {
    await init();
    for (const key of ["a", "b", "c"]) await openDoc(key, 10 * MB);
    await openDoc("a", 10 * MB);

    expect(core.openMemoryDocument).toHaveBeenCalledTimes(3);
    expect(core.closeMemoryDocument).not.toHaveBeenCalled();
  });

  it("keeps the document being rendered even when it alone exceeds the budget", async () => {
    await init();
    await openDoc("big", 200 * MB);
    await openDoc("big", 200 * MB);

    expect(core.openMemoryDocument).toHaveBeenCalledTimes(1);
    expect(core.closeMemoryDocument).not.toHaveBeenCalled();
  });
});
