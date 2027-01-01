// @vitest-environment jsdom
import { useEffect, useState, type ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import HomePage from "@editor/pages/HomePage";
import { SHOW_MOBILE_TOOLS_EVENT } from "@editor/constants/mobileViewEvents";

const state = vi.hoisted(() => ({
  mobile: false,
  workbench: "signing",
  mounted: vi.fn(),
  unmounted: vi.fn(),
  actions: {
    viewDerivedFromPathRef: { current: "/shared-sign" },
    setWorkbench: vi.fn(),
    setToolAndWorkbench: vi.fn(),
  },
  workflow: {
    selectedTool: null,
    selectedToolKey: null,
    readerMode: false,
    setReaderMode: vi.fn(),
    setLeftPanelView: vi.fn(),
    handleToolSelect: vi.fn(),
    handleBackToTools: vi.fn(),
    toolAvailability: {},
    customWorkbenchViews: [],
    toolRegistry: {},
  },
}));

vi.mock("@editor/hooks/useIsMobile", () => ({
  useIsMobile: () => state.mobile,
  useIsTouch: () => false,
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => state.workflow,
}));
vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationState: () => ({ workbench: state.workbench }),
  useNavigationActions: () => ({ actions: state.actions }),
  useNavigationGuard: () => ({ requestNavigation: vi.fn() }),
}));
vi.mock("@editor/contexts/SidebarContext", () => ({
  useSidebarContext: () => ({ sidebarRefs: {} }),
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: {} }),
}));
vi.mock("@editor/contexts/PreferencesContext", () => ({
  usePreferences: () => ({ preferences: { defaultStartupView: "tools" } }),
}));
vi.mock("@editor/contexts/file/fileHooks", () => ({
  useFileContext: () => ({ activeFiles: [] }),
}));
vi.mock("@editor/contexts/ViewerContext", () => ({
  useViewer: () => ({
    searchInterfaceActions: {},
    setActiveFileIndex: vi.fn(),
  }),
}));
vi.mock("@editor/contexts/TitleBarStripContext", () => ({
  useTitleBarStrip: () => ({ enabled: false }),
}));
vi.mock("@editor/contexts/QuickNavHostContext", () => ({
  useQuickNavHost: () => null,
}));
vi.mock("@editor/hooks/useDocumentMeta", () => ({ useDocumentMeta: vi.fn() }));
vi.mock("@editor/hooks/useBaseUrl", () => ({
  useBaseUrl: () => "http://localhost",
}));
vi.mock("@editor/hooks/signing/useOpenSigning", () => ({
  useOpenSigning: vi.fn(),
}));
vi.mock("@editor/hooks/useProcessingFolderCreation", () => ({
  useProcessingFolderCreation: () => ({ dialog: null }),
}));
vi.mock("@editor/components/policies/usePoliciesEnabled", () => ({
  usePoliciesEnabled: () => false,
}));
vi.mock("@editor/components/policies/PolicyAutoRunController", () => ({
  PolicyAutoRunController: () => null,
}));
vi.mock("@editor/components/shared/quickNav/QuickNavHostBridge", () => ({
  QuickNavHostBridge: () => null,
}));
vi.mock("@editor/components/shared/signing/SignMenu", () => ({
  SignMenu: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@editor/components/FileManager", () => ({ default: () => null }));
vi.mock("@editor/components/shared/FileSidebar", () => ({
  default: () => null,
}));
vi.mock("@editor/components/shared/MobileUploadModal", () => ({
  default: () => null,
}));
vi.mock("@editor/components/viewer/readerRail/ReaderRail", () => ({
  ReaderRail: () => null,
}));
vi.mock("@editor/components/viewer/readerRail/ReaderSuperSearch", () => ({
  ReaderSuperSearch: () => null,
}));
vi.mock("@editor/components/tools/RightSidebar", () => ({
  default: () => <aside aria-label="Tool panel" />,
}));
vi.mock("@editor/contexts/FilesPageContext", () => ({
  FilesPageProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@editor/components/layout/Workbench", () => ({
  default: function StatefulWorkbench() {
    const [view, setView] = useState("Signing sessions");
    const [draft, setDraft] = useState("");
    useEffect(() => {
      state.mounted();
      return () => state.unmounted();
    }, []);
    return (
      <main aria-label="Workbench">
        <h1>{view}</h1>
        <button onClick={() => setView("Request signatures")}>
          New request
        </button>
        <input
          aria-label="Draft"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </main>
    );
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.mobile = false;
  state.workbench = "signing";
  state.workflow.toolRegistry = {};
  state.workflow.toolAvailability = {};
  state.actions.viewDerivedFromPathRef.current = "/shared-sign";
});

function Page() {
  return (
    <MemoryRouter initialEntries={["/shared-sign"]}>
      <MantineProvider env="test">
        <HomePage />
      </MantineProvider>
    </MemoryRouter>
  );
}

it.each([false, true])(
  "preserves signing view and draft across repeated breakpoint changes (starts mobile: %s)",
  async (startsMobile) => {
    state.mobile = startsMobile;
    const user = userEvent.setup();
    const { rerender } = render(<Page />);
    await user.click(screen.getByRole("button", { name: "New request" }));
    await user.type(
      screen.getByRole("textbox", { name: "Draft" }),
      "Unsaved request",
    );
    const workbench = screen.getByRole("main", { name: "Workbench" });

    for (const mobile of [!startsMobile, startsMobile, !startsMobile]) {
      state.mobile = mobile;
      rerender(<Page />);
      expect(
        screen.getByRole("heading", { name: "Request signatures" }),
      ).toBeVisible();
      expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue(
        "Unsaved request",
      );
      expect(screen.getByRole("main", { name: "Workbench" })).toBe(workbench);
      expect(screen.getAllByRole("main", { name: "Workbench" })).toHaveLength(
        1,
      );
      expect(
        screen.queryByRole("button", { name: "signMenu.title" }) !== null,
      ).toBe(mobile);
      expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("complementary", { name: "Tool panel" }),
      ).not.toBeInTheDocument();
    }
    expect(state.mounted).toHaveBeenCalledTimes(1);
    expect(state.unmounted).not.toHaveBeenCalled();
  },
);

it("brings the tool panel into view on a phone when a viewer asks", async () => {
  state.mobile = true;
  state.workbench = "viewer";
  Element.prototype.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<Page />);
  const [tools, workbench] = screen.getAllByRole("tab");
  await user.click(workbench);
  expect(workbench).toHaveAttribute("aria-selected", "true");

  act(() => {
    window.dispatchEvent(new Event(SHOW_MOBILE_TOOLS_EVENT));
  });
  expect(tools).toHaveAttribute("aria-selected", "true");
});

it.each([
  [true, false, true],
  [true, true, false],
  [false, false, false],
])(
  "shows Automate in the mobile bar only when usable (available: %s, hidden: %s)",
  (available, hiddenFromToolList, shown) => {
    state.mobile = true;
    state.workflow.toolRegistry = { automate: { hiddenFromToolList } };
    state.workflow.toolAvailability = { automate: { available } };
    render(<Page />);
    expect(
      screen.queryByRole("button", { name: "quickAccess.automate" }) !== null,
    ).toBe(shown);
  },
);
