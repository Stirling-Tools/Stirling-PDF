// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { DndContext } from "@dnd-kit/core";
import { expect, it, vi } from "vitest";
import { DisabledFileTrack } from "@editor/components/pageTracks/DisabledFileTrack";
import type { FileId } from "@editor/types/file";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/hooks/useConvertToPdf", () => ({
  useConvertToPdf: (file: { name: string }) => ({
    available: file.name.endsWith(".tiff"),
    open: () => {},
  }),
}));

function show(name: string) {
  return render(
    <MantineProvider env="test">
      <DndContext>
        <DisabledFileTrack
          fileId={"file-1" as FileId}
          name={name}
          onClose={() => {}}
        />
      </DndContext>
    </MantineProvider>,
  );
}

it("points a convertible file at Convert", () => {
  show("scan.tiff");
  expect(screen.getByText("Convert to PDF to edit its pages")).toBeTruthy();
});

it("offers no conversion hint for a file Convert cannot take", () => {
  show("archive.zip");
  expect(screen.queryByText("Convert to PDF to edit its pages")).toBeNull();
});
