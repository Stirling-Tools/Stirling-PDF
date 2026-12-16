// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { AxiosRequestConfig } from "axios";
import { rememberUnprotectedPdf } from "@editor/tests/utils/testFileHelpers";
import type { StirlingFile } from "@editor/types/fileContext";
import {
  bindPdfAccess,
  clearPdfAccess,
  forgetPdfAccess,
} from "@editor/services/pdfAccessService";
import { allowConsole } from "@editor/tests/failOnConsole";

// A tool whose request for one file depends on the files before it (Bates numbers
// carry on across a batch) gets its own parameters for each file, in order, and
// can ask for the batch to be kept only if every file succeeds.

const post = vi.fn();
vi.mock("@editor/services/apiClient", () => ({
  default: { post: (...args: unknown[]) => post(...args) },
}));
vi.mock("@editor/utils/toolResponseProcessor", () => ({
  processResponse: (blob: Blob, files: { name: string }[]) =>
    Promise.resolve([new File([blob], `out-${files[0].name}`)]),
}));

const { useToolApiCalls } =
  await import("@editor/hooks/tools/shared/useToolApiCalls");

const file = (name: string): StirlingFile =>
  Object.assign(
    rememberUnprotectedPdf(
      new File(["test"], name, { type: "application/pdf" }),
    ),
    { fileId: name },
  ) as StirlingFile;

function run(
  files: StirlingFile[],
  paramsPerFile?: (start: number, files: File[]) => Promise<number[]>,
  allOrNothing?: () => boolean,
) {
  const buildFormData = vi.fn((start: number, input: File) => {
    const form = new FormData();
    form.set("name", input.name);
    form.set("start", String(start));
    return form;
  });
  const { processFiles } = renderHook(() => useToolApiCalls<number>()).result
    .current;
  return {
    buildFormData,
    result: processFiles(
      1,
      files,
      {
        endpoint: "/api/v1/misc/add-page-numbers",
        buildFormData,
        paramsPerFile,
        allOrNothing,
      },
      () => {},
      () => {},
    ),
  };
}

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: new Blob(["output"]), status: 200 });
  clearPdfAccess();
});

describe("processFiles per-file parameters", () => {
  it("builds each request from that file's parameters", async () => {
    const inputs = [file("a.pdf"), file("b.pdf"), file("c.pdf")];
    const { buildFormData, result } = run(inputs, async (start, files) =>
      files.map((_, index) => start + index * 10),
    );
    await result;

    expect(buildFormData.mock.calls.map(([start]) => start)).toEqual([
      1, 11, 21,
    ]);
  });

  it("gives every file the same parameters without the hook", async () => {
    const { buildFormData, result } = run([file("a.pdf"), file("b.pdf")]);
    await result;

    expect(buildFormData.mock.calls.map(([start]) => start)).toEqual([1, 1]);
  });
});

describe("processFiles all-or-nothing batches", () => {
  const failSecondRequest = () => {
    allowConsole.error(/\[processFiles\] Failed/);
    post
      .mockResolvedValueOnce({ data: new Blob(["output"]), status: 200 })
      .mockRejectedValueOnce(new Error("Request failed with status code 500"));
  };

  it("stops at the failed file and returns no outputs", async () => {
    failSecondRequest();
    const { result } = run(
      [file("a.pdf"), file("b.pdf"), file("c.pdf")],
      undefined,
      () => true,
    );

    await expect(result).rejects.toThrow(
      "No files were changed because b.pdf could not be processed.",
    );
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("keeps the files that succeed otherwise", async () => {
    failSecondRequest();
    const { result } = run(
      [file("a.pdf"), file("b.pdf"), file("c.pdf")],
      undefined,
      () => false,
    );

    const { outputFiles, failedInputs } = await result;
    expect(outputFiles.map((output) => output.name)).toEqual([
      "out-a.pdf",
      "out-c.pdf",
    ]);
    expect(failedInputs.map((failed) => failed.name)).toEqual(["b.pdf"]);
  });

  it.each([
    ["active", "b.pdf"],
    ["completed", "a.pdf"],
    ["queued", "c.pdf"],
  ])("stops when a %s file is closed mid-run", async (_state, name) => {
    const inputs = [file("a.pdf"), file("b.pdf"), file("c.pdf")];
    inputs.forEach((input) => bindPdfAccess(input, input.fileId));
    let completeRequest!: () => void;
    post
      .mockResolvedValueOnce({ data: new Blob(["output"]), status: 200 })
      .mockImplementationOnce(
        (_endpoint, _form, config: AxiosRequestConfig) =>
          new Promise((resolve, reject) => {
            completeRequest = () =>
              resolve({ data: new Blob(["output"]), status: 200 });
            config.signal?.addEventListener?.(
              "abort",
              () => reject(new DOMException("Closed", "AbortError")),
              { once: true },
            );
          }),
      );
    const { result } = run(inputs, undefined, () => true);

    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    forgetPdfAccess([name]);
    completeRequest();

    await expect(result).rejects.toThrow(
      `No files were changed because ${name} could not be processed.`,
    );
  });
});
