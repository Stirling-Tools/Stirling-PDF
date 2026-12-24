// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { expect, it, vi } from "vitest";
import DocumentThumbnail from "@editor/components/shared/filePreview/DocumentThumbnail";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/hooks/usePdfAccess", () => ({ usePdfAccess: () => null }));

it("falls back to the file-type icon when the thumbnail cannot render", () => {
  const onImageError = vi.fn();
  render(
    <MantineProvider env="test">
      <DocumentThumbnail
        file={new File([""], "scan.tif", { type: "image/tiff" })}
        thumbnail="data:image/tiff;base64,AAAA"
        onImageError={onImageError}
      />
    </MantineProvider>,
  );
  fireEvent.error(screen.getByRole("img"));
  expect(onImageError).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText("TIF")).toBeTruthy();
});
