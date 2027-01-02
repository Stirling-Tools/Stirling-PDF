// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useResetOnSelectionChange } from "@editor/hooks/tools/shared/useResetOnSelectionChange";

function setup() {
  const reset = vi.fn();
  const hook = renderHook(
    ({ selection, hasResults }) =>
      useResetOnSelectionChange(selection, hasResults, reset),
    { initialProps: { selection: "a", hasResults: false } },
  );
  return { reset, ...hook };
}

describe("useResetOnSelectionChange", () => {
  it("keeps the results when the run's outputs are selected", () => {
    const { reset, rerender } = setup();
    rerender({ selection: "a", hasResults: true });
    rerender({ selection: "a-v2", hasResults: true });
    expect(reset).not.toHaveBeenCalled();
  });

  it("drops the results when the user then picks another file", () => {
    const { reset, rerender } = setup();
    rerender({ selection: "a", hasResults: true });
    rerender({ selection: "a-v2", hasResults: true });
    rerender({ selection: "b", hasResults: true });
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("does nothing while there are no results", () => {
    const { reset, rerender } = setup();
    rerender({ selection: "b", hasResults: false });
    expect(reset).not.toHaveBeenCalled();
  });
});
