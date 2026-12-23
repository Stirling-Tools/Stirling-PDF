// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LocalEmbedPDF } from "@editor/components/viewer/LocalEmbedPDF";
import { expectConsole } from "@editor/tests/failOnConsole";

vi.mock("@editor/hooks/useLocalPdfiumEngine", () => ({
  useLocalPdfiumEngine: () => ({ engine: null, isLoading: false, error: null }),
}));
vi.mock("@editor/contexts/AppConfigContext", async (original) => ({
  ...(await original<object>()),
  useAppConfig: () => ({ config: null }),
}));

function storedPdf(read: () => Promise<ArrayBuffer>): File {
  const file = new File(["%PDF-1.7"], "stored.pdf", {
    type: "application/pdf",
  });
  file.arrayBuffer = read;
  return file;
}

function show(file: File, onDocumentLoadFailed = vi.fn()) {
  render(
    <MantineProvider>
      <LocalEmbedPDF
        file={file}
        fileId="stored"
        onDocumentLoadFailed={onDocumentLoadFailed}
      />
    </MantineProvider>,
  );
  return onDocumentLoadFailed;
}

describe("opening a file whose bytes don't arrive", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("replaces the spinner with an error when the read fails", async () => {
    expectConsole.error(/Failed to read file arrayBuffer/);
    const lost = new DOMException(
      "The object can not be found here.",
      "NotFoundError",
    );
    const failed = show(storedPdf(() => Promise.reject(lost)));

    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(screen.getByRole("alert").textContent).toContain(
      "viewer.fileUnreadable",
    );
    expect(screen.queryByText("viewer.loadingEngine")).toBeNull();
    expect(failed).toHaveBeenCalledWith("stored", lost);
  });

  test("says so when the read never answers, but keeps waiting", async () => {
    show(storedPdf(() => new Promise(() => {})));

    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(screen.queryByText("viewer.fileSlowWarning")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByText("viewer.fileSlowWarning")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
