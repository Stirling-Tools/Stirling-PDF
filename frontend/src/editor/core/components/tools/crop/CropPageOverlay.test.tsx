// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import CropPageOverlay from "@editor/components/tools/crop/CropPageOverlay";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { calculatePDFBounds } from "@editor/utils/cropCoordinates";
import { mantineTheme } from "@editor/theme/mantineTheme";
import { expectConsole } from "@editor/tests/failOnConsole";

const pdfWorker = vi.hoisted(() => ({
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

const pageAt = () => ({
  getViewport: () => ({ width: 100, height: 100 }),
  render: () => ({ promise: Promise.resolve() }),
  cleanup: vi.fn(),
});

const renderOverlay = (password?: string) =>
  render(
    <MantineProvider theme={mantineTheme}>
      <CropPageOverlay
        file={new File(["%PDF"], "doc.pdf")}
        password={password}
        pageNumbers={[1, 2]}
        pdfBounds={calculatePDFBounds(100, 100, 250, 250)}
      />
    </MantineProvider>,
  );

describe("CropPageOverlay", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("keeps the blended pages out of session capture", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    renderOverlay();

    const canvas = screen.getByTestId("crop-page-overlay");
    expect(canvas.parentElement?.className).toContain(privateContentClassName);
  });

  test("opens a password-protected PDF with its password", async () => {
    const context = { clearRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    pdfWorker.createDocument.mockResolvedValue({
      getPage: () => Promise.resolve(pageAt()),
    });
    renderOverlay("secret");

    await waitFor(() =>
      expect(pdfWorker.createDocument).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ password: "secret" }),
      ),
    );
  });

  test("shows an error instead of a partial blend when a page fails", async () => {
    const context = { clearRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    expectConsole.error(/Failed to render crop page overlay/);
    pdfWorker.createDocument.mockResolvedValue({
      getPage: (pageNumber: number) =>
        pageNumber === 1
          ? Promise.resolve(pageAt())
          : Promise.reject(new Error("broken page")),
    });
    renderOverlay();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not be rendered",
    );
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.clearRect).toHaveBeenCalledTimes(2);
  });
});
