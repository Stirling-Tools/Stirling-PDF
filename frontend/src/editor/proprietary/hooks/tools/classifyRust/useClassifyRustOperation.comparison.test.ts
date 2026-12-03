import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

// Each classifier is stubbed: the real Rust runs in useClassifyRustOperation.test.ts,
// and pdf.js cannot start the heuristic's worker under vitest.
vi.mock("@editor/services/apiClient", () => ({
  default: { post: vi.fn() },
}));
vi.mock("@editor/services/heuristic/heuristicClassification", () => ({
  classifyFileHeuristically: vi.fn(),
}));
vi.mock("@editor/services/rulesClassifier", () => ({
  classifyDocument: vi.fn(),
}));
vi.mock("@editor/services/pdfiumService", () => ({
  getPdfiumModule: vi.fn(async () => ({})),
  openRawDocumentSafe: vi.fn(async () => 1),
  saveRawDocument: vi.fn(async () => new ArrayBuffer(8)),
  closeDocAndFreeBuffer: vi.fn(),
}));

import apiClient from "@editor/services/apiClient";
import { classifyFileHeuristically } from "@editor/services/heuristic/heuristicClassification";
import { classifyDocument } from "@editor/services/rulesClassifier";
import {
  CLASSIFY_RUST_ENDPOINT,
  CLASSIFY_RUST_WASM_ENDPOINT,
  classifyRustOperationConfig,
  decodeVerdict,
} from "@editor/hooks/tools/classifyRust/useClassifyRustOperation";
import { defaultParameters } from "@editor/hooks/tools/classifyRust/useClassifyRustParameters";
import {
  onComparison,
  type ClassifyComparison,
} from "@editor/services/classifyComparison";
import { expectConsole } from "@editor/tests/failOnConsole";

const VERDICT = {
  labels: ["facture"],
  confidence: "high",
  probability: 0.97,
  score: 61,
  candidates: [{ label: "facture", score: 61, evidence: ['phrase "請求書"'] }],
};

/** Base64 of the verdict's UTF-8, as the server encodes it. */
function encoded(verdict: unknown): string {
  const utf8 = new TextEncoder().encode(JSON.stringify(verdict));
  return btoa(String.fromCharCode(...utf8));
}

function pdf(name: string): File {
  return new File(["%PDF-1.7"], name, { type: "application/pdf" });
}

function respondWith(headers: Record<string, string>) {
  (apiClient.post as Mock).mockResolvedValueOnce({
    data: new Blob(["%PDF-1.7 labelled"]),
    headers,
  });
}

describe("decodeVerdict", () => {
  it("decodes UTF-8 evidence from Base64", () => {
    expect(decodeVerdict(encoded(VERDICT))).toEqual(VERDICT);
  });

  it("returns null without a usable header", () => {
    expect(decodeVerdict(undefined)).toBeNull();
    expect(decodeVerdict("not base64 json")).toBeNull();
  });
});

describe("classifyRust comparison", () => {
  let comparisons: ClassifyComparison[];
  let stopListening: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    (classifyFileHeuristically as Mock).mockResolvedValue({
      labels: ["facture"],
      confidence: "medium",
      score: 30,
      language: "ja",
      packs: ["ja"],
    });
    (classifyDocument as Mock).mockResolvedValue(VERDICT);
    (apiClient.post as Mock).mockResolvedValue({
      data: new Blob(["%PDF-1.7 labelled"]),
      headers: { "x-stirling-classification": encoded(VERDICT) },
    });
    comparisons = [];
    stopListening = onComparison((c) => comparisons.push(c));
  });

  afterEach(() => stopListening());

  async function run(files: File[]) {
    return classifyRustOperationConfig.customProcessor(
      defaultParameters,
      files,
    );
  }

  it("runs every classifier on each file and changes no files", async () => {
    const result = await run([pdf("scan.pdf")]);

    expect(result).toEqual({ files: [], consumedAllInputs: true });
    expect(comparisons[0].files).toEqual([
      {
        fileName: "scan.pdf",
        typescript: expect.objectContaining({ labels: ["facture"] }),
        rustBrowser: VERDICT,
        rustServer: VERDICT,
        rustServerWasm: VERDICT,
      },
    ]);
  });

  it("posts the file to the native and the wasm endpoint", async () => {
    await run([pdf("scan.pdf")]);

    const calls = (apiClient.post as Mock).mock.calls;
    expect(calls.map(([endpoint]) => endpoint)).toEqual([
      CLASSIFY_RUST_ENDPOINT,
      CLASSIFY_RUST_WASM_ENDPOINT,
    ]);
    expect((calls[0][1] as FormData).get("fileInput")).toBeInstanceOf(File);
  });

  it("records the verdict before the browser save, as the pipeline step's output carries it", async () => {
    await run([pdf("scan.pdf")]);

    expect(classifyDocument).toHaveBeenCalledWith(1, "scan.pdf", true);
  });

  it("sums each classifier's time, splitting the server's from Server-Timing", async () => {
    respondWith({
      "x-stirling-classification": encoded(VERDICT),
      "server-timing": "classify;dur=3.5, process;dur=7.5",
    });
    respondWith({
      "x-stirling-classification": encoded(VERDICT),
      "server-timing": "classify;dur=1.5, process;dur=2.5",
    });
    respondWith({
      "x-stirling-classification": encoded(VERDICT),
      "server-timing": "classify;dur=30, process;dur=40",
    });
    respondWith({
      "x-stirling-classification": encoded(VERDICT),
      "server-timing": "classify;dur=10, process;dur=20",
    });

    await run([pdf("a.pdf"), pdf("b.pdf")]);

    const { timings } = comparisons[0];
    expect(timings.typescript).toEqual(expect.any(Number));
    expect(timings.rustBrowser).toEqual({
      classify: expect.any(Number),
      withSaving: expect.any(Number),
    });
    expect(timings.rustServer).toEqual({
      roundTrip: expect.any(Number),
      classify: 5,
      withSaving: 10,
    });
    expect(timings.rustServerWasm).toEqual({
      roundTrip: expect.any(Number),
      classify: 40,
      withSaving: 60,
    });
  });

  it("keeps the round trip when the server's timing is not readable", async () => {
    await run([pdf("scan.pdf")]);

    expect(comparisons[0].timings.rustServer).toEqual({
      roundTrip: expect.any(Number),
      classify: null,
      withSaving: null,
    });
  });

  it("still compares the other classifiers when the native server path fails", async () => {
    expectConsole.warn(/Rust natively on the server failed on scan\.pdf/);
    (apiClient.post as Mock).mockRejectedValueOnce(new Error("503"));

    await run([pdf("scan.pdf")]);

    const [comparison] = comparisons;
    expect(comparison.files[0]).toMatchObject({
      rustBrowser: VERDICT,
      rustServer: null,
      rustServerWasm: VERDICT,
    });
    expect(comparison.timings.rustServer).toBeNull();
    expect(comparison.timings.rustServerWasm).not.toBeNull();
  });

  it("reports no time for a classifier that read none of the files", async () => {
    expectConsole.warn(/TypeScript failed on scan\.pdf/);
    (classifyFileHeuristically as Mock).mockRejectedValue(
      new Error("unreadable"),
    );

    await run([pdf("scan.pdf")]);

    expect(comparisons[0].files[0].typescript).toBeNull();
    expect(comparisons[0].timings.typescript).toBeNull();
  });
});
