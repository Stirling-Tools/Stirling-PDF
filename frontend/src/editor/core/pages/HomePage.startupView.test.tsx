// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { MantineProvider } from "@mantine/core";
import { AppProviders } from "@editor/components/AppProviders";
import { PlatformProviders } from "@editor/components/PlatformProviders";
import HomePage from "@editor/pages/HomePage";
import SettingsPage from "@editor/pages/SettingsPage";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import {
  useNavigationActions,
  useNavigationState,
} from "@editor/contexts/NavigationContext";
import NavigationWarningModal from "@editor/components/shared/NavigationWarningModal";
import { QuickNavHostProvider } from "@editor/contexts/QuickNavHostContext";
import { QuickNavRailHost } from "@editor/components/shared/quickNav/QuickNavRailHost";
import { allowConsole } from "@editor/tests/failOnConsole";
import type { ToolId } from "@editor/types/toolId";

vi.mock("@editor/hooks/useDocumentMeta", () => ({ useDocumentMeta: () => {} }));
// Document and tool panels are outside the navigation contract; loading them
// under coverage can time out before the real pages and providers settle.
vi.mock("@editor/components/layout/Workbench", () => ({ default: () => null }));
vi.mock("@editor/components/tools/RightSidebar", () => ({
  default: () => null,
}));
vi.mock("@editor/components/FileManager", () => ({ default: () => null }));

const seen = { pathname: "", readerMode: false };
let showPage: () => void = () => {};
let backToTools: () => void = () => {};
let selectTool: (id: ToolId) => void = () => {};
let goBack: () => void = () => {};
let goToSettings: () => void = () => {};
let setReaderMode: (on: boolean) => void = () => {};
let navigation: ReturnType<typeof useNavigationState>;
let navigationActions: ReturnType<typeof useNavigationActions>["actions"];

function Probe() {
  seen.pathname = useLocation().pathname;
  const navigate = useNavigate();
  const workflow = useToolWorkflow();
  navigation = useNavigationState();
  navigationActions = useNavigationActions().actions;
  seen.readerMode = workflow.readerMode;
  backToTools = workflow.handleBackToTools;
  selectTool = workflow.handleToolSelect;
  setReaderMode = workflow.setReaderMode;
  goBack = () => navigate(-1);
  goToSettings = () => navigate("/settings/general");
  return null;
}

// Holds the page back behind already-mounted providers, as the desktop shell
// does until its auth check settles.
function Page({ late }: { late: boolean }) {
  const [shown, setShown] = useState(!late);
  const { pathname } = useLocation();
  showPage = () => setShown(true);
  return (
    <>
      <Probe />
      <NavigationWarningModal />
      {shown &&
        (pathname.startsWith("/settings") ? <SettingsPage /> : <HomePage />)}
    </>
  );
}

function renderApp(late = false) {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <MantineProvider>
        <QuickNavHostProvider>
          <QuickNavRailHost />
          <PlatformProviders
            appConfigProviderProps={{
              initialConfig: {},
              bootstrapMode: "non-blocking",
              autoFetch: false,
            }}
          >
            <AppProviders>
              <Page late={late} />
            </AppProviders>
          </PlatformProviders>
        </QuickNavHostProvider>
      </MantineProvider>
    </MemoryRouter>,
  );
}

async function expectSettledInReader() {
  await vi.waitFor(() => expect(seen.pathname).toBe("/reader"));
  // Settled there, not just passing through on the way back to the editor.
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(seen).toEqual({ pathname: "/reader", readerMode: true });
}

describe("default startup view: Reader", () => {
  beforeEach(() => {
    // setImmediate stays real: React's scheduler and fake-indexeddb run on it.
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    // The full provider tree settles asynchronously outside act().
    allowConsole.error(/not wrapped in act/);
    localStorage.clear();
    localStorage.setItem(
      "stirlingpdf_preferences",
      JSON.stringify({ defaultStartupView: "read" }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["with the providers", false],
    ["after the providers", true],
  ])(
    "opens reading when the page mounts %s",
    async (_label, late) => {
      renderApp(late);
      if (late) {
        await vi.waitFor(() => expect(seen.readerMode).toBe(true));
        act(() => showPage());
      }
      await expectSettledInReader();
    },
    15000,
  );

  it("keeps the editor on a reload", async () => {
    const navigation = vi
      .spyOn(performance, "getEntriesByType")
      .mockReturnValue([{ type: "reload" } as PerformanceNavigationTiming]);
    try {
      renderApp();
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(seen).toEqual({ pathname: "/", readerMode: false });
    } finally {
      navigation.mockRestore();
    }
  }, 15000);

  it("returns to reading from the brand mark", async () => {
    renderApp();
    await expectSettledInReader();
    act(() => backToTools());
    await vi.waitFor(() =>
      expect(seen).toEqual({ pathname: "/", readerMode: false }),
    );
    fireEvent.click(document.querySelector(".quick-nav-brand-button")!);
    await expectSettledInReader();
  }, 15000);

  it("returns to reading from a selected tool and Back reopens that tool", async () => {
    renderApp();
    await expectSettledInReader();
    act(() => selectTool("compress"));
    await vi.waitFor(() =>
      expect(seen).toEqual({ pathname: "/compress", readerMode: false }),
    );

    fireEvent.click(document.querySelector(".quick-nav-brand-button")!);
    await expectSettledInReader();

    act(() => goBack());
    await vi.waitFor(() =>
      expect(seen).toEqual({ pathname: "/compress", readerMode: false }),
    );
  }, 15000);

  it("returns from settings to reading with one brand click", async () => {
    renderApp();
    await expectSettledInReader();
    act(() => backToTools());
    await vi.waitFor(() => expect(seen.readerMode).toBe(false));
    act(() => goToSettings());
    await vi.waitFor(() => expect(seen.pathname).toBe("/settings/general"));

    fireEvent.click(document.querySelector(".quick-nav-brand-button")!);
    await expectSettledInReader();
  }, 15000);

  it("opens reading from the rail while a tool is open", async () => {
    renderApp();
    await expectSettledInReader();
    act(() => selectTool("compress"));
    await vi.waitFor(() =>
      expect(seen).toEqual({ pathname: "/compress", readerMode: false }),
    );

    act(() => setReaderMode(true));
    await expectSettledInReader();
  }, 15000);

  it.each([
    ["cancel", "state"],
    ["discard", "state"],
    ["cancel", "checker"],
    ["discard", "checker"],
  ])(
    "waits for the unsaved-changes decision from the brand mark: %s (%s)",
    async (decision, dirtySource) => {
      renderApp();
      await expectSettledInReader();
      act(() => selectTool("multiTool"));
      await vi.waitFor(() => {
        expect(seen).toEqual({ pathname: "/multi-tool", readerMode: false });
        expect(navigation.workbench).toBe("pageEditor");
      });
      if (dirtySource === "checker") {
        let dirty = true;
        act(() => {
          navigationActions.registerUnsavedChangesChecker(() => dirty);
          navigationActions.registerNavigationWarningHandlers({
            onDiscardAndContinue: async () => {
              dirty = false;
            },
          });
        });
      } else {
        act(() => navigationActions.setHasUnsavedChanges(true));
      }

      fireEvent.click(document.querySelector(".quick-nav-brand-button")!);
      await vi.waitFor(() =>
        expect(navigation.showNavigationWarning).toBe(true),
      );
      expect(seen).toEqual({ pathname: "/multi-tool", readerMode: false });
      expect(navigation.selectedTool).toBe("multiTool");
      expect(navigation.workbench).toBe("pageEditor");

      if (decision === "cancel") {
        fireEvent.click(screen.getByRole("button", { name: "keepWorking" }));
        await vi.waitFor(() =>
          expect(navigation.showNavigationWarning).toBe(false),
        );
        expect(seen).toEqual({ pathname: "/multi-tool", readerMode: false });
        expect(navigation.selectedTool).toBe("multiTool");
        expect(navigation.workbench).toBe("pageEditor");
        expect(navigation.hasUnsavedChanges).toBe(true);
      } else {
        fireEvent.click(screen.getByTestId("unsaved-discard"));
        await expectSettledInReader();
        expect(navigation.workbench).toBe("viewer");
        expect(navigation.selectedTool).toBeNull();
        expect(navigation.hasUnsavedChanges).toBe(false);
        expect(navigation.showNavigationWarning).toBe(false);
        expect(navigation.pendingNavigation).toBeNull();
      }
    },
    15000,
  );
});
