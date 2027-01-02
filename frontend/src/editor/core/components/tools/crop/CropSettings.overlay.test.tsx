// @vitest-environment jsdom
import { describe, expect, test, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import CropSettings from "@editor/components/tools/crop/CropSettings";
import { useCropParameters } from "@editor/hooks/tools/crop/useCropParameters";
import { mantineTheme } from "@editor/theme/mantineTheme";

const pdfWorker = vi.hoisted(() => ({
  numPages: 1,
  createDocument: vi.fn(),
  destroyDocument: vi.fn(),
}));

vi.mock("@editor/services/pdfWorkerManager", () => ({
  pdfWorkerManager: pdfWorker,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/hooks/tools/shared/useViewScopedFiles", () => {
  const file = Object.assign(new File(["%PDF"], "doc.pdf"), {
    fileId: "file-1",
  });
  const stub = { id: "file-1", name: "doc.pdf", thumbnailUrl: null };
  return {
    useViewScopedFiles: () => [file],
    useViewScopedFileStubs: () => [stub],
  };
});
vi.mock("@editor/components/shared/filePreview/DocumentThumbnail", () => ({
  default: () => <div data-testid="first-page-thumbnail" />,
}));
const readableOverride = vi.hoisted(() => ({
  value: null as { file: File; password?: string } | null,
}));
vi.mock("@editor/hooks/useReadablePdf", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@editor/hooks/useReadablePdf")>();
  return {
    useReadablePdf: (file: File | null | undefined) => {
      const readable = actual.useReadablePdf(file);
      return readableOverride.value ?? readable;
    },
  };
});
const overlayBounds = vi.hoisted(() => new Set<unknown>());
const overlaySource = vi.hoisted(() => ({
  file: null as File | null,
  password: undefined as string | undefined,
}));
vi.mock("@editor/components/tools/crop/CropPageOverlay", () => ({
  default: ({
    file,
    password,
    pageNumbers,
    pdfBounds,
  }: {
    file: File;
    password?: string;
    pageNumbers: number[];
    pdfBounds: unknown;
  }) => {
    overlayBounds.add(pdfBounds);
    overlaySource.file = file;
    overlaySource.password = password;
    return <div data-testid="page-overlay">{pageNumbers.join(",")}</div>;
  },
}));

const loadedDocument = (numPages: number) => ({
  numPages,
  getPage: async () => ({
    getViewport: () => ({ width: 595.28, height: 841.89 }),
  }),
});

const Harness = () => {
  const parameters = useCropParameters();
  return (
    <MantineProvider theme={mantineTheme}>
      <CropSettings parameters={parameters} />
    </MantineProvider>
  );
};

const showPageInput = () => {
  fireEvent.click(screen.getByText("Apply to selected"));
  return screen.getByRole("textbox", { name: /Pages to Crop/ });
};

describe("CropSettings page overlay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overlayBounds.clear();
    readableOverride.value = null;
    pdfWorker.createDocument.mockImplementation(async () =>
      loadedDocument(pdfWorker.numPages),
    );
  });

  test("offers no overlay for a single-page document", async () => {
    pdfWorker.numPages = 1;
    render(<Harness />);

    expect(await screen.findByTestId("first-page-thumbnail")).toBeTruthy();
    expect(screen.queryByLabelText("Overlay all pages")).toBeNull();
  });

  test("blends the pages to crop once the overlay is switched on", async () => {
    pdfWorker.numPages = 3;
    render(<Harness />);

    const toggle = await screen.findByLabelText("Overlay all pages");
    expect(screen.getByTestId("first-page-thumbnail")).toBeTruthy();

    fireEvent.click(toggle);

    expect(screen.getByTestId("page-overlay").textContent).toBe("1,2,3");
    expect(screen.queryByTestId("first-page-thumbnail")).toBeNull();
  });

  test("blends the readable copy of a protected file, with its password", async () => {
    pdfWorker.numPages = 3;
    const decrypted = new File(["%PDF"], "decrypted.pdf");
    readableOverride.value = { file: decrypted, password: "secret" };
    render(<Harness />);

    fireEvent.click(await screen.findByLabelText("Overlay all pages"));

    expect(overlaySource.file).toBe(decrypted);
    expect(overlaySource.password).toBe("secret");
  });

  test("shows a single selected page instead of the first one", async () => {
    pdfWorker.numPages = 3;
    render(<Harness />);
    fireEvent.click(await screen.findByLabelText("Overlay all pages"));

    fireEvent.change(showPageInput(), { target: { value: "3" } });

    expect(screen.getByTestId("page-overlay").textContent).toBe("3");
  });

  test("blends every page again once the crop applies to all", async () => {
    pdfWorker.numPages = 3;
    render(<Harness />);
    fireEvent.click(await screen.findByLabelText("Overlay all pages"));
    fireEvent.change(showPageInput(), { target: { value: "3" } });

    fireEvent.click(screen.getByText("Apply to all"));

    expect(screen.getByTestId("page-overlay").textContent).toBe("1,2,3");
  });

  test("blends the pages the crop request will change", async () => {
    pdfWorker.numPages = 10;
    render(<Harness />);
    fireEvent.click(await screen.findByLabelText("Overlay all pages"));
    const pageInput = showPageInput();

    fireEvent.change(pageInput, { target: { value: "3n+1" } });
    expect(screen.getByTestId("page-overlay").textContent).toBe("4,7,10");

    fireEvent.change(pageInput, { target: { value: "1,8-" } });
    expect(screen.getByTestId("page-overlay").textContent).toBe("1,8,9,10");
  });

  test("waits for a newly viewed file's page count before blending it", async () => {
    pdfWorker.numPages = 3;
    const { rerender } = render(<Harness />);
    fireEvent.click(await screen.findByLabelText("Overlay all pages"));
    expect(screen.getByTestId("page-overlay").textContent).toBe("1,2,3");

    let finishLoad: ((pdf: unknown) => void) | undefined;
    pdfWorker.createDocument.mockImplementationOnce(
      () => new Promise((resolve) => (finishLoad = resolve)),
    );
    readableOverride.value = { file: new File(["%PDF"], "short.pdf") };
    rerender(<Harness />);
    await waitFor(() => expect(finishLoad).toBeDefined());

    expect(screen.queryByTestId("page-overlay")).toBeNull();
    await act(async () => finishLoad?.(loadedDocument(2)));
    expect(screen.getByTestId("page-overlay").textContent).toBe("1,2");
  });

  test("ignores the page count of a superseded load", async () => {
    pdfWorker.numPages = 3;
    const { rerender } = render(<Harness />);
    await screen.findByLabelText("Overlay all pages");

    let finishStaleLoad: ((pdf: unknown) => void) | undefined;
    pdfWorker.createDocument.mockImplementationOnce(
      () => new Promise((resolve) => (finishStaleLoad = resolve)),
    );
    rerender(<Harness />);
    await waitFor(() => expect(finishStaleLoad).toBeDefined());
    const settledLoads = pdfWorker.destroyDocument.mock.calls.length;
    rerender(<Harness />);
    await waitFor(() =>
      expect(pdfWorker.destroyDocument.mock.calls.length).toBeGreaterThan(
        settledLoads,
      ),
    );
    const staleDocument = loadedDocument(2);
    await act(async () => finishStaleLoad?.(staleDocument));
    await waitFor(() =>
      expect(pdfWorker.destroyDocument).toHaveBeenCalledWith(staleDocument),
    );
    fireEvent.click(screen.getByLabelText("Overlay all pages"));

    expect(screen.getByTestId("page-overlay").textContent).toBe("1,2,3");
  });

  test("keeps the overlay's bounds while the crop area moves", async () => {
    pdfWorker.numPages = 3;
    render(<Harness />);
    fireEvent.click(await screen.findByLabelText("Overlay all pages"));
    const loads = pdfWorker.destroyDocument.mock.calls.length;

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("tour:setCropArea", {
          detail: { x: 10, y: 10, width: 100, height: 100 },
        }),
      );
    });

    await waitFor(() =>
      expect(pdfWorker.destroyDocument.mock.calls.length).toBeGreaterThan(
        loads,
      ),
    );
    expect(overlayBounds.size).toBe(1);
  });
});
