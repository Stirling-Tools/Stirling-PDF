// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useConvertToPdf } from "@editor/hooks/useConvertToPdf";
import type { FileId } from "@editor/types/file";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  convertAvailable: true,
}));
vi.mock("@editor/contexts/FileContext", () => ({
  useFileActions: () => ({
    actions: {
      setSelectedFiles: (ids: string[]) =>
        state.calls.push(`select:${ids.join(",")}`),
    },
  }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflowData: () => ({
    toolAvailability: { convert: { available: state.convertAvailable } },
  }),
  useToolWorkflowActions: () => ({
    handleToolSelect: (id: string) => state.calls.push(`tool:${id}`),
  }),
}));

const FILE_ID = "file-1" as FileId;

beforeEach(() => {
  state.calls = [];
  state.convertAvailable = true;
});

describe("useConvertToPdf", () => {
  it("offers Convert for a type the conversion matrix lists", () => {
    const { result } = renderHook(() =>
      useConvertToPdf({ name: "scan.tiff" }, FILE_ID),
    );
    expect(result.current.available).toBe(true);
  });

  it("does not offer Convert for unlisted types, missing names or a disabled tool", () => {
    const zip = renderHook(() =>
      useConvertToPdf({ name: "setup.exe" }, FILE_ID),
    );
    expect(zip.result.current.available).toBe(false);
    const bare = renderHook(() => useConvertToPdf({ name: "file-1" }, FILE_ID));
    expect(bare.result.current.available).toBe(false);
    state.convertAvailable = false;
    const disabled = renderHook(() =>
      useConvertToPdf({ name: "scan.tiff" }, FILE_ID),
    );
    expect(disabled.result.current.available).toBe(false);
  });

  it("selects the file before opening Convert", () => {
    const { result } = renderHook(() =>
      useConvertToPdf({ name: "scan.tiff" }, FILE_ID),
    );
    result.current.open();
    expect(state.calls).toEqual(["select:file-1", "tool:convert"]);
  });
});
