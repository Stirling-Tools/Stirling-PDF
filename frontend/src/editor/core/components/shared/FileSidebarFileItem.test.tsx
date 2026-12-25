// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FileItem,
  formatFileDate,
  splitFileName,
} from "@editor/components/shared/FileSidebarFileItem";
import type { FileId } from "@editor/types/file";

vi.mock("@editor/hooks/useLazyThumbnail", () => ({
  useLazyThumbnail: () => undefined,
}));

const fileId = "file-1" as FileId;

function renderItem(props: Partial<Parameters<typeof FileItem>[0]> = {}) {
  render(
    <MantineProvider>
      <FileItem
        fileId={fileId}
        name="Q3 Board Pack.pdf"
        isSelected={false}
        isActive={false}
        isViewedInViewer={false}
        onClick={vi.fn()}
        onEyeClick={vi.fn()}
        {...props}
      />
    </MantineProvider>,
  );
}

function openMenu() {
  fireEvent.click(screen.getByLabelText("fileSidebar.fileItem.moreActions"));
}

it("names the OneDrive file an update will replace and links to it", async () => {
  const onSaveToOneDrive = vi.fn();
  const onOpenInOneDrive = vi.fn();
  renderItem({
    hasOneDriveOrigin: true,
    oneDriveName: "Q3 Board Pack (draft).pdf",
    onSaveToOneDrive,
    onSaveToOneDriveFolder: vi.fn(),
    onOpenInOneDrive,
  });
  openMenu();

  const update = await screen.findByTestId("file-save-onedrive");
  expect(update.textContent).toContain("oneDriveSave.updateOriginal");
  expect(screen.getByTestId("file-save-onedrive-target").textContent).toBe(
    "oneDriveSave.replaces",
  );
  expect(screen.getByTestId("file-save-onedrive-folder").textContent).toContain(
    "oneDriveSave.uploadToOneDrive",
  );

  fireEvent.click(screen.getByTestId("file-open-onedrive"));
  expect(onOpenInOneDrive).toHaveBeenCalledWith(fileId);
  expect(onSaveToOneDrive).not.toHaveBeenCalled();
});

it("leaves out the replaced name when it matches the file's own", async () => {
  renderItem({
    hasOneDriveOrigin: true,
    oneDriveName: "Q3 Board Pack.pdf",
    onSaveToOneDrive: vi.fn(),
  });
  openMenu();

  expect(await screen.findByTestId("file-save-onedrive")).toBeTruthy();
  expect(screen.queryByTestId("file-save-onedrive-target")).toBeNull();
});

it("marks a file that came from OneDrive", () => {
  renderItem({ hasOneDriveOrigin: true });
  expect(screen.getByTestId("file-onedrive-badge")).toBeTruthy();
});

it("offers only an upload to OneDrive for a local file", async () => {
  renderItem({
    onSaveToOneDrive: vi.fn(),
    onSaveToOneDriveFolder: vi.fn(),
    onOpenInOneDrive: vi.fn(),
  });
  expect(screen.queryByTestId("file-onedrive-badge")).toBeNull();
  openMenu();

  const upload = await screen.findByTestId("file-save-onedrive-folder");
  expect(upload.textContent).toContain("oneDriveSave.uploadToOneDrive");
  expect(screen.queryByTestId("file-save-onedrive")).toBeNull();
  expect(screen.queryByTestId("file-open-onedrive")).toBeNull();
});

// The menu is portaled, but React still bubbles its keys up to the item.
it("selects on Enter only when the item itself has focus", async () => {
  const onClick = vi.fn();
  renderItem({
    onClick,
    hasOneDriveOrigin: true,
    onOpenInOneDrive: vi.fn(),
  });
  openMenu();
  onClick.mockClear();

  fireEvent.keyDown(await screen.findByTestId("file-open-onedrive"), {
    key: "Enter",
  });
  expect(onClick).not.toHaveBeenCalled();

  fireEvent.keyDown(document.querySelector(".file-sidebar-file-item")!, {
    key: "Enter",
  });
  expect(onClick).toHaveBeenCalledWith(fileId);
});

// The tail is what stays visible when a long name is cut, so it must carry the
// extension and the end of the name, where similar files usually differ.
it("keeps the extension and the end of the name in the tail", () => {
  expect(splitFileName("Quarterly report final v3.pdf")).toEqual([
    "Quarterly report fi",
    "nal v3.pdf",
  ]);
  expect(splitFileName("notes")).toEqual(["", "notes"]);
  // The cut would land inside the emoji's two halves; it moves back to keep it whole.
  expect(splitFileName("report😀12345.pdf")).toEqual(["report", "😀12345.pdf"]);
  expect(splitFileName("README")).toEqual(["", "README"]);
  expect(splitFileName("Minutes 2024.03.14 board meeting")).toEqual([
    "Minutes 2024.03.14 board m",
    "eeting",
  ]);
});

// The sidebar date follows the interface language, not a fixed US locale.
describe("formatFileDate", () => {
  const at = (year: number, month: number, day: number, hour = 9) =>
    new Date(year, month, day, hour).getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 21, 15, 30));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("names yesterday in the interface language", () => {
    expect(formatFileDate(at(2026, 11, 20), "de-DE")).toBe("Gestern");
    expect(formatFileDate(at(2026, 11, 20), "en-GB")).toBe("Yesterday");
  });

  it("formats today's time with the locale's own clock", () => {
    expect(formatFileDate(at(2026, 11, 21, 10), "en-US")).toBe("10:00 am");
    expect(formatFileDate(at(2026, 11, 21, 10), "de-DE")).toBe("10:00");
  });

  it("keeps US English when no locale is given", () => {
    expect(formatFileDate(at(2026, 11, 20))).toBe("Yesterday");
    expect(formatFileDate(at(2026, 11, 16))).toBe("Wednesday");
    expect(formatFileDate(at(2026, 10, 3))).toBe("Nov 3");
  });

  it("formats the Tibetan interface code as Tibetan, not Chinese", () => {
    expect(formatFileDate(at(2026, 11, 16), "zh-BO")).toBe(
      formatFileDate(at(2026, 11, 16), "bo"),
    );
    expect(formatFileDate(at(2026, 11, 16), "zh-BO")).not.toBe(
      formatFileDate(at(2026, 11, 16), "zh-CN"),
    );
  });

  it("formats the weekday and older dates in the interface language", () => {
    expect(formatFileDate(at(2026, 11, 16), "de-DE")).toBe("Mittwoch");
    expect(formatFileDate(at(2026, 11, 16), "en-US")).toBe("Wednesday");
    expect(formatFileDate(at(2026, 10, 3), "de-DE")).toBe("3. Nov.");
    expect(formatFileDate(at(2026, 10, 3), "en-US")).toBe("Nov 3");
  });
});
