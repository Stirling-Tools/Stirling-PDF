// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  MeasurementProvider,
  useMeasurements,
} from "@editor/contexts/MeasurementContext";

const app = vi.hoisted(() => ({
  selectedTool: null as string | null,
  workbench: "viewer",
  readerMode: false,
}));

vi.mock("@editor/contexts/NavigationContext", () => ({
  useNavigationState: () => app,
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflow: () => app,
}));

const renderMeasurements = () =>
  renderHook(() => useMeasurements(), { wrapper: MeasurementProvider });

describe("MeasurementProvider", () => {
  beforeEach(() => {
    Object.assign(app, {
      selectedTool: null,
      workbench: "viewer",
      readerMode: false,
    });
  });

  test("measures while the Measure tool is selected", () => {
    const { result, rerender } = renderMeasurements();
    expect(result.current.measuresInPlace).toBe(false);
    expect(result.current.isToolOpen).toBe(false);
    app.selectedTool = "measure";
    rerender();
    expect(result.current.isToolOpen).toBe(true);
  });

  test.each([{ readerMode: true }, { workbench: "signing" }])(
    "measures distances in place with %o, until that view is left",
    (view) => {
      Object.assign(app, view);
      const { result, rerender } = renderMeasurements();
      expect(result.current.measuresInPlace).toBe(true);
      act(() => result.current.setMode("area"));
      act(() => result.current.setMeasuringInPlace(true));
      expect(result.current.isToolOpen).toBe(true);
      expect(result.current.mode).toBe("distance");

      Object.assign(app, { readerMode: false, workbench: "viewer" });
      rerender();
      expect(result.current.isToolOpen).toBe(false);
      Object.assign(app, view);
      rerender();
      expect(result.current.isToolOpen).toBe(false);
    },
  );
});
