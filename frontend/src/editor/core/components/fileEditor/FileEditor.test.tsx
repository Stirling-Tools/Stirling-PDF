// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { beforeEach, expect, it, vi } from "vitest";
import type { StirlingFile } from "@editor/types/fileContext";

const virtualRows = vi.hoisted(() => vi.fn());
const virtualState = vi.hoisted(() => ({
  range: { start: 0, end: 3 },
  padTop: 0,
  padBottom: 0,
  columns: 1,
  active: true,
}));
const stubs = vi.hoisted(() => ({
  items: [
    { id: "a", name: "a.pdf" },
    { id: "b", name: "b.pdf" },
  ],
}));

vi.mock("@editor/components/filesPage/useVirtualFileRows", () => ({
  useVirtualFileRows: (...args: unknown[]) => {
    virtualRows(...args);
    return {
      range: virtualState.range,
      padTop: virtualState.padTop,
      padBottom: virtualState.padBottom,
      columns: virtualState.columns,
      active: virtualState.active,
      setContainer: () => {},
    };
  },
  rowHeightPx: (isGrid: boolean) => (isGrid ? 224 : 48),
}));

vi.mock("@editor/contexts/FileContext", () => {
  const selection = { selectedFileIds: [], setSelectedFiles: vi.fn() };
  const state = {
    files: { byId: {}, ids: [] },
    ui: { isProcessing: false },
  };
  const selectors = {
    getStirlingFileStubs: () => stubs.items as unknown as StirlingFile[],
    getFile: (id: string) => new File(["x"], `${id}.pdf`),
  };
  return {
    useFileState: () => ({ state, selectors }),
    useFileManagement: () => ({
      addFiles: vi.fn(),
      removeFiles: vi.fn(),
      reorderFiles: vi.fn(),
    }),
    useFileActions: () => ({
      actions: {
        updateStirlingFileStub: vi.fn(),
        addStirlingFileStubs: vi.fn(),
      },
    }),
    useFileSelection: () => selection,
  };
});
vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationActions: () => ({ actions: { setWorkbench: vi.fn() } }),
}));
vi.mock("@editor/contexts/ViewerContext", () => ({
  useViewer: () => ({ setActiveFileIndex: vi.fn(), setActiveFileId: vi.fn() }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => ({ selectedTool: undefined }),
}));
vi.mock("@editor/hooks/usePolicyFileBadges", () => ({
  usePolicyFileBadges: () => new Map(),
}));
vi.mock("@editor/components/fileEditor/FileEditorThumbnail", () => ({
  default: ({
    file,
    hidden,
    onInteractionChange,
    onDownloadFile,
  }: {
    file: { id: string };
    hidden?: boolean;
    onInteractionChange?: (fileId: string, active: boolean) => void;
    onDownloadFile: (fileId: string) => void;
  }) => (
    <div
      data-testid="file-thumbnail"
      data-file-id={file.id}
      data-hidden={hidden ? "true" : undefined}
    >
      <button
        type="button"
        data-testid={`open-interaction-${file.id}`}
        onClick={() => onInteractionChange?.(file.id, true)}
      />
      <button
        type="button"
        data-testid={`close-interaction-${file.id}`}
        onClick={() => onInteractionChange?.(file.id, false)}
      />
      <button
        type="button"
        data-testid={`download-${file.id}`}
        onClick={() => onDownloadFile(file.id)}
      />
    </div>
  ),
}));
vi.mock("@editor/components/fileEditor/AddFileCard", () => ({
  default: () => (
    <div data-testid="add-file-card-cell">
      <div data-testid="add-file-card" />
    </div>
  ),
}));
vi.mock("@editor/components/shared/FilePickerModal", () => ({
  default: () => null,
}));
vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));
vi.mock("@editor/services/exportWithPolicy", () => ({
  downloadFileWithPolicy: vi.fn(),
}));
vi.mock("@editor/services/zipFileService", () => ({ zipFileService: {} }));
vi.mock("@editor/hooks/useSaveStoredFile", () => ({
  useSaveStoredFile: () => ({
    saveStoredFile: vi.fn(),
    isUnsaved: () => false,
    targetFor: () => null,
  }),
}));

import FileEditor from "@editor/components/fileEditor/FileEditor";
import { alert } from "@editor/components/toast";
import { downloadFileWithPolicy } from "@editor/services/exportWithPolicy";

const renderEditor = () =>
  render(
    <MantineProvider>
      <FileEditor />
    </MantineProvider>,
  );

beforeEach(() => {
  virtualRows.mockClear();
  virtualState.range = { start: 0, end: 3 };
  virtualState.padTop = 0;
  virtualState.padBottom = 0;
  virtualState.columns = 1;
  virtualState.active = true;
  stubs.items = [
    { id: "a", name: "a.pdf" },
    { id: "b", name: "b.pdf" },
  ];
});

it("measures rendered row height and reads the grid gap from computed styles", () => {
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      const height =
        this.getAttribute("data-testid") === "add-file-card-cell" ? 300 : 400;
      return {
        width: 260,
        height,
        top: 0,
        left: 0,
        right: 260,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });
  try {
    renderEditor();

    expect(virtualRows).toHaveBeenLastCalledWith(3, 400, true, {
      gap: 24,
      firstRowHeight: 300,
    });
  } finally {
    rectSpy.mockRestore();
  }
});

it("subtracts the measured grid gap from both spacers", () => {
  virtualState.range = { start: 0, end: 2 };
  virtualState.padTop = 400;
  virtualState.padBottom = 300;

  const { container } = renderEditor();

  const spacers = container.querySelectorAll(
    '[aria-hidden="true"][class*="virtualPad"]',
  );
  expect(spacers).toHaveLength(2);
  expect(spacers[0]?.getAttribute("style")).toContain("height: 376px");
  expect(spacers[1]?.getAttribute("style")).toContain("height: 276px");
});

it("keeps thumbnails mounted across column-count changes", () => {
  const { container, rerender } = renderEditor();
  const firstThumbnail = container.querySelector(
    '[data-testid="file-thumbnail"]',
  );
  expect(firstThumbnail).toBeTruthy();

  virtualState.columns = 2;
  rerender(
    <MantineProvider>
      <FileEditor />
    </MantineProvider>,
  );

  expect(container.querySelector('[data-testid="file-thumbnail"]')).toBe(
    firstThumbnail,
  );
});

it("keeps an active card mounted off-flow when it leaves the rendered slice", () => {
  const { container, rerender } = renderEditor();
  const activeCard = container.querySelector('[data-file-id="a"]');
  expect(activeCard).toBeTruthy();
  fireEvent.click(screen.getByTestId("open-interaction-a"));

  virtualState.range = { start: 2, end: 3 };
  rerender(
    <MantineProvider>
      <FileEditor />
    </MantineProvider>,
  );

  const hiddenCard = container.querySelector('[data-file-id="a"]');
  expect(hiddenCard).toBe(activeCard);
  expect(hiddenCard?.getAttribute("data-hidden")).toBe("true");

  fireEvent.click(screen.getByTestId("close-interaction-a"));
  expect(container.querySelector('[data-file-id="a"]')).toBeNull();
});

it("caps the inactive grid by viewport rows and column count", () => {
  stubs.items = Array.from({ length: 20 }, (_, index) => ({
    id: `file-${index}`,
    name: `file-${index}.pdf`,
  }));
  virtualState.range = { start: 0, end: 21 };
  virtualState.columns = 2;
  virtualState.active = false;
  const originalHeight = window.innerHeight;
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 1000,
  });
  try {
    const { container } = renderEditor();

    // 1000px viewport / 224px estimate = 5 rows x 2 columns = 10 items,
    // of which the first is the AddFileCard.
    expect(
      container.querySelectorAll('[data-testid="file-thumbnail"]').length,
    ).toBe(9);
  } finally {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: originalHeight,
    });
  }
});

it("tells the user why a download failed", async () => {
  vi.mocked(downloadFileWithPolicy).mockRejectedValueOnce(
    new Error("Windows refused the save"),
  );
  renderEditor();

  fireEvent.click(screen.getByTestId("download-a"));

  await waitFor(() =>
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({
        alertType: "error",
        body: "Windows refused the save",
      }),
    ),
  );
});
