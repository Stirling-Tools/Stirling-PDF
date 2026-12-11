// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useIsFullscreenExpanded } from "@editor/components/tools/FullscreenToolPanel";

const workflow = {
  toolPanelMode: "fullscreen",
  leftPanelView: "toolPicker",
  readerMode: false,
};

const navigation = {
  selectedTool: null as string | null,
};

vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => workflow,
}));
vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationState: () => navigation,
}));
vi.mock("@editor/hooks/useIsMobile", () => ({
  useIsMobile: () => false,
}));

describe("useIsFullscreenExpanded", () => {
  beforeEach(() => {
    workflow.toolPanelMode = "fullscreen";
    workflow.leftPanelView = "toolPicker";
    workflow.readerMode = false;
    navigation.selectedTool = null;
  });

  it("is expanded in fullscreen mode when no tool is selected", () => {
    const { result } = renderHook(() => useIsFullscreenExpanded());
    expect(result.current).toBe(true);
  });

  it("is collapsed when Multi Tool is selected", () => {
    navigation.selectedTool = "multiTool";
    const { result } = renderHook(() => useIsFullscreenExpanded());
    expect(result.current).toBe(false);
  });

  it("is collapsed in sidebar mode", () => {
    workflow.toolPanelMode = "sidebar";
    const { result } = renderHook(() => useIsFullscreenExpanded());
    expect(result.current).toBe(false);
  });
});
