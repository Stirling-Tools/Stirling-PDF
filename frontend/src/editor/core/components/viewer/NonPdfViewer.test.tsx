// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NonPdfViewer } from "@editor/components/viewer/NonPdfViewer";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/hooks/useConvertToPdf", () => ({
  useConvertToPdf: () => ({ available: true, open: () => {} }),
}));
vi.mock("@editor/contexts/FileContext", () => ({
  useAllFiles: () => ({ files: [] }),
}));
vi.mock("@editor/contexts/ViewerContext", () => ({
  useViewer: () => ({ activeFileIndex: 0 }),
}));

beforeEach(() => {
  URL.createObjectURL = () => "blob:stub";
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  delete (URL as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
});

function show(file: File) {
  return render(
    <MantineProvider env="test">
      <NonPdfViewer file={file} />
    </MantineProvider>,
  );
}

it("shows the preview-unavailable state with Convert when an image fails to decode", () => {
  show(new File([""], "scan.tiff", { type: "image/tiff" }));
  fireEvent.error(screen.getByAltText("scan.tiff"));
  expect(screen.queryByAltText("scan.tiff")).toBeNull();
  expect(
    screen.getByText("Preview not available for this file type"),
  ).toBeTruthy();
  expect(screen.getAllByText("Convert to PDF").length).toBeGreaterThan(0);
});

it("tries a newly opened image afresh after another failed", () => {
  const view = show(new File([""], "scan.tiff", { type: "image/tiff" }));
  fireEvent.error(screen.getByAltText("scan.tiff"));
  view.rerender(
    <MantineProvider env="test">
      <NonPdfViewer file={new File([""], "photo.png", { type: "image/png" })} />
    </MantineProvider>,
  );
  expect(screen.getByAltText("photo.png")).toBeTruthy();
});
