// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { beforeEach, expect, it, vi } from "vitest";
import { ConvertImageButton } from "@editor/tools/pdfTextEditor/components/ConvertImageButton";
import type { FileId } from "@editor/types/file";

const state = vi.hoisted(() => ({ available: true, open: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/hooks/useConvertToPdf", () => ({
  useConvertToPdf: () => ({ available: state.available, open: state.open }),
}));

beforeEach(() => {
  state.available = true;
  state.open.mockClear();
});

function show(file: File | null) {
  return render(
    <MantineProvider env="test">
      <ConvertImageButton file={file} fileId={"file-1" as FileId} />
    </MantineProvider>,
  );
}

it("opens Convert for an image the editor refused", () => {
  show(new File([""], "photo.jpg", { type: "" }));
  fireEvent.click(screen.getByTestId("pdf-editor-convert-image"));
  expect(state.open).toHaveBeenCalledTimes(1);
});

it("stays hidden for a PDF, a missing file or when Convert is unavailable", () => {
  show(new File([""], "doc.pdf", { type: "application/pdf" }));
  show(null);
  state.available = false;
  show(new File([""], "photo.jpg", { type: "image/jpeg" }));
  expect(screen.queryByTestId("pdf-editor-convert-image")).toBeNull();
});
