// @vitest-environment jsdom
import { describe, test, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import apiClient from "@editor/services/apiClient";
import { expectConsole } from "@editor/tests/failOnConsole";
import { useServerAutomations } from "@editor/hooks/tools/automate/useServerAutomations";
import type { ToolRegistry } from "@editor/data/toolsTaxonomy";

vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn() },
}));

const mockGet = vi.mocked(apiClient.get);

const registry = {
  compress: { operationConfig: { endpoint: "/api/v1/misc/compress-pdf" } },
} as unknown as Partial<ToolRegistry>;

const folderScanJson = JSON.stringify({
  name: "Shrink",
  pipeline: [
    {
      operation: "/api/v1/misc/compress-pdf",
      parameters: { compressionLevel: 5, fileInput: "automated" },
    },
  ],
});

describe("useServerAutomations", () => {
  beforeEach(() => vi.clearAllMocks());

  test("maps server folder configs to runnable automations", async () => {
    mockGet.mockResolvedValue({
      data: {
        pipelineConfigsWithNames: [{ json: folderScanJson, name: "Shrink" }],
      },
    });

    const { result } = renderHook(() => useServerAutomations(registry));

    await waitFor(() => expect(result.current.automations).toHaveLength(1));
    expect(mockGet).toHaveBeenCalledWith(
      "/api/v1/ui-data/pipeline",
      expect.anything(),
    );
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.automations[0]).toMatchObject({
      id: "server-0",
      name: "Shrink",
      icon: "server",
      operations: [
        { operation: "compress", parameters: { compressionLevel: 5 } },
      ],
    });
  });

  test("ignores the empty-folder placeholder and unparseable configs", async () => {
    expectConsole.warn(/Skipping server automation "broken"/);
    mockGet.mockResolvedValue({
      data: {
        pipelineConfigsWithNames: [
          { json: "", name: "No preloaded configs found" },
          { json: "{not json", name: "broken" },
        ],
      },
    });

    const { result } = renderHook(() => useServerAutomations(registry));

    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    await waitFor(() => expect(result.current.automations).toEqual([]));
  });

  test("reports a failed load", async () => {
    expectConsole.warn(/Failed to load server automations/);
    mockGet.mockRejectedValue(new Error("500"));

    const { result } = renderHook(() => useServerAutomations(registry));

    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.automations).toEqual([]);
  });
});
