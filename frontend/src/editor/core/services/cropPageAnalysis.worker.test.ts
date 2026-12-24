import { beforeEach, expect, it, vi } from "vitest";

const client = vi.hoisted(() => {
  class RenderWorkerUnavailable extends Error {}
  return {
    RenderWorkerUnavailable,
    canRenderInWorker: () => true,
    readPagesInWorker: vi.fn(),
    releaseWorkerDocument: vi.fn(),
  };
});
const pdfium = vi.hoisted(() => ({
  getPdfiumModule: vi.fn(async () => ({ FPDF_GetPageCount: () => 0 })),
  openRawDocumentSafe: vi.fn(async () => 1),
  closeDocAndFreeBuffer: vi.fn(),
}));
vi.mock("@editor/services/pdfRenderWorkerClient", () => client);
vi.mock("@editor/services/pdfiumService", () => pdfium);

import { analysePages } from "@editor/services/cropPageAnalysis";
import type { PageToRead } from "@editor/utils/pdfiumPageContent";

const PDF = new Blob(["%PDF-1.7"]);

function answerWith(pageCount: number): void {
  client.readPagesInWorker.mockImplementation(
    async (
      _key: string,
      _pdf: Blob,
      _password: string,
      pages: PageToRead[],
    ) => ({
      pageCount,
      readings: pages.map(({ withInk }) => ({
        geometry: { view: [0, 0, 100, 100], rotate: 0 },
        size: { width: 100, height: 100 },
        runs: [],
        ink: withInk ? [] : null,
      })),
    }),
  );
}

beforeEach(() => vi.clearAllMocks());

it("reads every page once, rendering only the pages asked for", async () => {
  answerWith(10);
  const pages = await analysePages(PDF, { pages: [2, 9], password: "secret" });

  expect(pages.map((page) => page.pageIndex)).toEqual([2, 9]);
  const asked = client.readPagesInWorker.mock.calls.flatMap(
    (call) => call[3] as PageToRead[],
  );
  expect(asked.map((page) => page.index)).toEqual([...Array(10).keys()]);
  expect(
    asked.filter((page) => page.withInk).map((page) => page.index),
  ).toEqual([2, 9]);
  expect(
    client.readPagesInWorker.mock.calls.every((call) => call[2] === "secret"),
  ).toBe(true);
  expect(client.releaseWorkerDocument).toHaveBeenCalledTimes(1);
  expect(pdfium.openRawDocumentSafe).not.toHaveBeenCalled();
});

it("releases the document when aborted between batches", async () => {
  answerWith(100);
  const controller = new AbortController();
  const answer = client.readPagesInWorker.getMockImplementation()!;
  client.readPagesInWorker.mockImplementation(async (...args) => {
    if (args[3].length > 0) controller.abort();
    return answer(...args);
  });

  await expect(
    analysePages(PDF, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(client.readPagesInWorker).toHaveBeenCalledTimes(2);
  expect(client.releaseWorkerDocument).toHaveBeenCalledTimes(1);
});

it("reads on the main thread when the worker cannot start", async () => {
  client.readPagesInWorker.mockRejectedValue(
    new client.RenderWorkerUnavailable("blocked"),
  );
  await expect(analysePages(PDF)).resolves.toEqual([]);
  expect(pdfium.openRawDocumentSafe).toHaveBeenCalledTimes(1);
  expect(pdfium.closeDocAndFreeBuffer).toHaveBeenCalledTimes(1);
});

it("reports a failure inside the worker instead of trying again", async () => {
  client.readPagesInWorker.mockRejectedValue(new Error("out of memory"));
  await expect(analysePages(PDF)).rejects.toThrow("out of memory");
  expect(pdfium.openRawDocumentSafe).not.toHaveBeenCalled();
});
