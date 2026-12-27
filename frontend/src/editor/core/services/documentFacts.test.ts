import { beforeEach, describe, expect, it, vi } from "vitest";

const readDocumentFactsInWorker = vi.hoisted(() => vi.fn());

vi.mock("@editor/services/pdfRenderWorkerClient", () => ({
  canRenderInWorker: () => true,
  readDocumentFactsInWorker,
}));
vi.mock("@editor/services/pdfAccessService", () => ({
  getPdfAccess: () => undefined,
}));

const { getDocumentFacts, forgetDocumentFacts } =
  await import("@editor/services/documentFacts");

const FACTS = { formType: 0, attachmentCount: 0 };
let n = 0;
const wrapper = (name: string) =>
  new File(["%PDF-1.7"], name, { type: "application/pdf", lastModified: 1 });

describe("getDocumentFacts", () => {
  beforeEach(() => {
    readDocumentFactsInWorker.mockReset();
    readDocumentFactsInWorker.mockResolvedValue(FACTS);
  });

  it("reads once for every wrapper of the same file", async () => {
    const name = `shared-${n++}.pdf`;
    await getDocumentFacts(wrapper(name));
    await expect(getDocumentFacts(wrapper(name))).resolves.toEqual(FACTS);
    expect(readDocumentFactsInWorker).toHaveBeenCalledTimes(1);
  });

  it("reads again after a failed read", async () => {
    const file = wrapper(`retry-${n++}.pdf`);
    readDocumentFactsInWorker.mockRejectedValueOnce(new Error("worker gone"));
    await expect(getDocumentFacts(file)).resolves.toBeNull();
    await expect(getDocumentFacts(file)).resolves.toEqual(FACTS);
    expect(readDocumentFactsInWorker).toHaveBeenCalledTimes(2);
  });

  it("reads a forgotten file afresh", async () => {
    const name = `removed-${n++}.pdf`;
    const removed = wrapper(name);
    await getDocumentFacts(removed);
    forgetDocumentFacts(removed);
    await getDocumentFacts(wrapper(name));
    expect(readDocumentFactsInWorker).toHaveBeenCalledTimes(2);
  });
});
