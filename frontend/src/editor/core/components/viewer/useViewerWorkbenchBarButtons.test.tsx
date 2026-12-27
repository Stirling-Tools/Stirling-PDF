// @vitest-environment jsdom
import { turnPurviewOn } from "@editor/tests/utils/purviewSwitch";
import { render, renderHook, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { PdfPermissionFlag } from "@embedpdf/models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkbenchBarButtonWithAction } from "@editor/hooks/useWorkbenchBarButtons";
import { useViewerWorkbenchBarButtons } from "@editor/components/viewer/useViewerWorkbenchBarButtons";

const state = vi.hoisted(() => ({
  registered: [] as WorkbenchBarButtonWithAction[],
  known: new Set<string>(),
  opened: new Set<string>(),
  access: null as null | Record<string, unknown>,
  selectedTool: null as string | null,
}));

vi.mock("@editor/hooks/useWorkbenchBarButtons", () => ({
  useWorkbenchBarButtons: (buttons: WorkbenchBarButtonWithAction[]) => {
    state.registered = buttons;
  },
}));
vi.mock("@editor/contexts/ViewerContext", () => ({
  useViewer: () => ({
    activeFileId: "file-1",
    isThumbnailSidebarVisible: false,
    isBookmarkSidebarVisible: false,
    isAttachmentSidebarVisible: false,
    isLayerSidebarVisible: false,
    hasLayers: false,
    isCommentsSidebarVisible: false,
    toggleCommentsSidebar: vi.fn(),
    isSearchInterfaceVisible: false,
    registerImmediatePanUpdate: () => () => undefined,
    panActions: { disablePan: vi.fn() },
  }),
}));
vi.mock("@editor/hooks/usePdfAccess", () => ({
  usePdfAccess: () => state.access,
}));
vi.mock("@editor/services/rightsManagedPdf", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/rightsManagedPdf")
  >()),
  isKnownRightsManagedPdf: (fileId: string) => state.known.has(fileId),
  getOpenedRightsManagedPdf: (fileId: string) =>
    state.opened.has(fileId) ? {} : undefined,
}));
vi.mock("@editor/contexts/SidebarContext", () => ({
  useSidebarContext: () => ({ sidebarRefs: {} }),
  useOptionalSidebarContext: () => null,
}));
vi.mock("@editor/hooks/useWorkbenchBarTooltipSide", () => ({
  useWorkbenchBarTooltipSide: () => ({ position: "left" }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => ({
    handleToolSelect: vi.fn(),
    handleToolSelectForced: vi.fn(),
    handleBackToTools: vi.fn(),
    clearToolSelection: vi.fn(),
    setLeftPanelView: vi.fn(),
    setReaderMode: vi.fn(),
    readerMode: false,
    toolRegistry: {},
  }),
  useToolWorkflowActions: () => ({
    handleToolSelect: vi.fn(),
    handleToolSelectForced: vi.fn(),
  }),
}));
vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationState: () => ({ selectedTool: state.selectedTool }),
  useNavigationActions: () => ({ actions: { requestNavigation: vi.fn() } }),
  useNavigationGuard: () => ({ requestNavigation: vi.fn() }),
}));
vi.mock("@editor/contexts/RedactionContext", () => ({
  useRedaction: () => ({ redactionsApplied: false, activeType: null }),
  useRedactionMode: () => ({ pendingCount: 0 }),
}));
vi.mock("@editor/components/viewer/useViewerReadAloud", () => ({
  useViewerReadAloud: () => ({
    isReadingAloud: false,
    speechRate: 1,
    speechLanguage: "en-US",
    speechVoice: null,
    supportedLanguageCodes: new Set<string>(),
    handleReadAloud: vi.fn(),
    handleSpeechRateChange: vi.fn(),
    handleSpeechLanguageChange: vi.fn(),
  }),
}));

beforeEach(turnPurviewOn);

beforeEach(() => {
  state.registered = [];
  state.known.clear();
  state.opened.clear();
  state.access = null;
  state.selectedTool = null;
  vi.stubGlobal("speechSynthesis", {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useViewerWorkbenchBarButtons", () => {
  it("disables every viewer control while a Purview file is still locked", () => {
    state.known.add("file-1");
    renderHook(() => useViewerWorkbenchBarButtons());
    expect(state.registered.length).toBeGreaterThan(0);
    expect(state.registered.every((button) => button.disabled)).toBe(true);
  });

  it("enables the controls once the Purview file is opened", () => {
    state.known.add("file-1");
    state.opened.add("file-1");
    renderHook(() => useViewerWorkbenchBarButtons());
    expect(state.registered.some((button) => button.disabled)).toBe(false);
  });

  it.each([
    ["blocks Edit Text without", PdfPermissionFlag.Print, true],
    ["allows Edit Text with", PdfPermissionFlag.ModifyContents, false],
  ])("%s the Purview edit right", (_, flags, blocked) => {
    state.known.add("file-1");
    state.opened.add("file-1");
    state.access = { rightsManaged: true, encrypted: true, permissions: flags };
    renderHook(() => useViewerWorkbenchBarButtons());
    const editText = state.registered.find((b) => b.id === "viewer-edit-text");
    render(
      <MantineProvider>
        {editText?.render?.({
          id: "viewer-edit-text",
          disabled: false,
          allButtonsDisabled: false,
          triggerAction: vi.fn(),
          active: false,
        })}
      </MantineProvider>,
    );
    const button = screen.getByTestId("viewer-edit-text");
    expect(button.hasAttribute("disabled")).toBe(blocked);
  });

  it("keeps the Edit Text exit usable when the shown file forbids editing", () => {
    state.known.add("file-1");
    state.opened.add("file-1");
    state.access = { rightsManaged: true, encrypted: true, permissions: 0 };
    state.selectedTool = "pdfTextEditor";
    renderHook(() => useViewerWorkbenchBarButtons());
    const editText = state.registered.find((b) => b.id === "viewer-edit-text");
    render(
      <MantineProvider>
        {editText?.render?.({
          id: "viewer-edit-text",
          disabled: false,
          allButtonsDisabled: false,
          triggerAction: vi.fn(),
          active: true,
        })}
      </MantineProvider>,
    );
    expect(screen.getByTestId("viewer-edit-text")).toBeEnabled();
  });

  it("judges a preview by its own protection, not the active file's", () => {
    state.known.add("file-1");
    const preview = new File(["%PDF-1.7"], "preview.pdf");
    renderHook(() =>
      useViewerWorkbenchBarButtons(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        preview,
      ),
    );
    expect(state.registered.some((button) => button.disabled)).toBe(false);
  });
});
