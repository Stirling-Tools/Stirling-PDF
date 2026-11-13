import { describe, expect, test, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
vi.mock("@editor/components/tools/crop/CropPageOverlay", () => ({
  default: ({ pageNumbers }: { pageNumbers: number[] }) => (
    <div data-testid="page-overlay">{pageNumbers.join(",")}</div>
  ),
}));

const Harness = () => {
  const parameters = useCropParameters();
  return (
    <MantineProvider theme={mantineTheme}>
      <CropSettings parameters={parameters} />
    </MantineProvider>
  );
};

describe("CropSettings page overlay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pdfWorker.createDocument.mockImplementation(async () => ({
      numPages: pdfWorker.numPages,
      getPage: async () => ({
        getViewport: () => ({ width: 595.28, height: 841.89 }),
      }),
    }));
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
});
