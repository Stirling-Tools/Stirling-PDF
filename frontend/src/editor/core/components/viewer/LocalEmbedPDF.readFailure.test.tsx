// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LocalEmbedPDF } from "@editor/components/viewer/LocalEmbedPDF";
import { expectConsole } from "@editor/tests/failOnConsole";

const mocks = vi.hoisted(() => ({ engine: null as object | null }));
vi.mock("@editor/hooks/useLocalPdfiumEngine", () => ({
  useLocalPdfiumEngine: () => ({
    engine: mocks.engine,
    isLoading: false,
    error: null,
  }),
}));
vi.mock("@embedpdf/core/react", async (original) => ({
  ...(await original<object>()),
  EmbedPDF: () => <div data-testid="open-document" />,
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

function show(file: File, fileId = "stored") {
  const onDocumentLoadFailed = vi.fn();
  const viewer = (shown: File, id: string) => (
    <MantineProvider>
      <LocalEmbedPDF
        file={shown}
        fileId={id}
        onDocumentLoadFailed={onDocumentLoadFailed}
      />
    </MantineProvider>
  );
  const { rerender } = render(viewer(file, fileId));
  return {
    onDocumentLoadFailed,
    switchTo: (next: File, id: string) => rerender(viewer(next, id)),
  };
}

const lostPdf = () =>
  storedPdf(() => Promise.reject(new DOMException("gone", "NotFoundError")));
const silentPdf = () => storedPdf(() => new Promise(() => {}));
const passTime = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("opening a file whose bytes don't arrive", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.engine = null;
  });
  afterEach(() => vi.useRealTimers());

  test("replaces the spinner with an error when the read fails", async () => {
    expectConsole.error(/Failed to read file arrayBuffer/);
    const lost = new DOMException(
      "The object can not be found here.",
      "NotFoundError",
    );
    const { onDocumentLoadFailed } = show(
      storedPdf(() => Promise.reject(lost)),
    );

    await passTime(0);

    expect(screen.getByRole("alert").textContent).toContain(
      "viewer.fileUnreadable",
    );
    expect(screen.queryByText("viewer.loadingEngine")).toBeNull();
    expect(onDocumentLoadFailed).toHaveBeenCalledWith("stored", lost);
  });

  test("says so when the read never answers, but keeps waiting", async () => {
    show(silentPdf());

    await passTime(14_000);
    expect(screen.queryByText("viewer.fileSlowWarning")).toBeNull();

    await passTime(2_000);
    expect(screen.getByText("viewer.fileSlowWarning")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("gives each version its own wait", async () => {
    const { switchTo } = show(silentPdf(), "v1");
    await passTime(14_000);

    switchTo(silentPdf(), "v2");
    await passTime(2_000);
    expect(screen.queryByText("viewer.fileSlowWarning")).toBeNull();

    await passTime(14_000);
    expect(screen.getByText("viewer.fileSlowWarning")).toBeTruthy();
  });

  test("drops an old failure while the same version is read again", async () => {
    expectConsole.error(/Failed to read file arrayBuffer/);
    const { switchTo } = show(lostPdf(), "v1");
    await passTime(0);
    expect(screen.getByRole("alert")).toBeTruthy();

    switchTo(silentPdf(), "v2");
    await passTime(0);
    switchTo(silentPdf(), "v1");
    await passTime(0);

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("viewer.loadingEngine")).toBeTruthy();
  });

  test("keeps the open version up, with a notice, when the next one can't be read", async () => {
    expectConsole.error(/Failed to read file arrayBuffer/);
    mocks.engine = {};
    const readable = storedPdf(() => Promise.resolve(new ArrayBuffer(8)));
    const { switchTo } = show(readable, "v1");
    await passTime(0);
    expect(screen.getByTestId("open-document")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();

    switchTo(lostPdf(), "v2");
    await passTime(0);
    expect(screen.getByTestId("open-document")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "viewer.versionUnreadable",
    );

    switchTo(readable, "v1");
    await passTime(0);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
