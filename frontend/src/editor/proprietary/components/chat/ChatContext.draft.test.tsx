import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  SubcategoryId,
  ToolCategoryId,
  type ToolRegistryEntry,
} from "@editor/data/toolsTaxonomy";
import { asRegistryConfig } from "@editor/hooks/tools/shared/toolOperationTypes";
import { compressOperationConfig } from "@editor/hooks/tools/compress/useCompressOperation";
import { addWatermarkOperationConfig } from "@editor/hooks/tools/addWatermark/useAddWatermarkOperation";
import { offerAutomationToBuilder } from "@editor/services/automationBuilderHandoff";
import { automationStorage } from "@editor/services/automationStorage";
import { ChatProvider, useChat } from "@editor/components/chat/ChatContext";

const handleToolSelect = vi.fn();

function entry(over: Partial<ToolRegistryEntry>): ToolRegistryEntry {
  return {
    icon: null,
    name: "",
    component: null,
    description: "",
    categoryId: ToolCategoryId.RECOMMENDED_TOOLS,
    subcategoryId: SubcategoryId.GENERAL,
    automationSettings: null,
    ...over,
  };
}

const regularTools = {
  compress: entry({
    name: "Compress",
    operationConfig: asRegistryConfig(compressOperationConfig),
  }),
  watermark: entry({
    name: "Add Watermark",
    operationConfig: asRegistryConfig(addWatermarkOperationConfig),
  }),
};

vi.mock("@editor/contexts/FileContext", () => ({
  useAllFiles: () => ({ files: [], fileStubs: [] }),
  useFileActions: () => ({
    actions: { consumeFiles: vi.fn(), addFiles: vi.fn() },
  }),
}));
vi.mock("@editor/contexts/ToolRegistryContext", () => ({
  useToolRegistry: () => ({ regularTools }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/contexts/ToolWorkflowContext")
  >()),
  useToolWorkflowActions: () => ({ handleToolSelect }),
}));
vi.mock("@editor/services/automationBuilderHandoff", () => ({
  offerAutomationToBuilder: vi.fn(),
}));
vi.mock("@editor/services/automationStorage", () => ({
  automationStorage: { saveAutomation: vi.fn(), updateAutomation: vi.fn() },
}));
vi.mock("@editor/services/apiClient", () => ({ default: { get: vi.fn() } }));
vi.mock("@editor/services/aiBaseUrl", () => ({
  getAiBaseUrl: async () => "http://ai.test",
}));
vi.mock("@editor/services/apiClientSetup", () => ({
  getAuthHeaders: async () => ({}),
}));

function stream(result: unknown): Response {
  return new Response(
    new TextEncoder().encode(
      `event:result\ndata:${JSON.stringify(result)}\n\n`,
    ),
  );
}

async function send(result: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => stream(result)),
  );
  const { result: chat } = renderHook(() => useChat(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ChatProvider>{children}</ChatProvider>
    ),
  });
  await act(() =>
    chat.current.sendMessage(
      "make an automation that compresses and then watermarks with CONFIDENTIAL",
    ),
  );
  await waitFor(() => expect(chat.current.isLoading).toBe(false));
  return chat.current.messages.at(-1)?.content ?? "";
}

const draftResult = {
  outcome: "draft",
  draft: {
    name: "Shrink and mark",
    description: "Compresses then watermarks.",
    objective: "Prepare documents for sharing.",
    steps: [
      {
        kind: "tool",
        tool: "/api/v1/misc/compress-pdf",
        parameters: { optimizeLevel: 5 },
      },
      {
        kind: "tool",
        tool: "/api/v1/security/add-watermark",
        parameters: { watermarkType: "text", watermarkText: "CONFIDENTIAL" },
      },
    ],
  },
};

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("AI chat drafting an automation", () => {
  it("opens the drafted steps in the Automate builder without saving them", async () => {
    const reply = await send(draftResult);

    expect(handleToolSelect).toHaveBeenCalledWith("automate");
    expect(offerAutomationToBuilder).toHaveBeenCalledOnce();
    const [automation] = vi.mocked(offerAutomationToBuilder).mock.calls[0];
    expect(automation.name).toBe("Shrink and mark");
    expect(automation.operations.map((op) => op.operation)).toEqual([
      "compress",
      "watermark",
    ]);
    expect(automation.operations[1].parameters).toMatchObject({
      watermarkText: "CONFIDENTIAL",
    });
    expect(automationStorage.saveAutomation).not.toHaveBeenCalled();
    expect(reply).toContain("chat.responses.draft_ready");
    expect(reply).toContain("1. Compress\n2. Add Watermark");
    expect(reply).not.toContain("chat.responses.draft_skipped");
  });

  it("names the steps it left out", async () => {
    const reply = await send({
      ...draftResult,
      draft: {
        ...draftResult.draft,
        steps: [
          ...draftResult.draft.steps,
          {
            kind: "ai_tool",
            title: "Summarise",
            description: "Write a summary.",
            tool: "/api/v1/ai/summarise",
            instruction: "Summarise it.",
          },
        ],
      },
    });

    expect(reply).toContain("chat.responses.draft_skipped");
    expect(offerAutomationToBuilder).toHaveBeenCalledOnce();
  });

  it("opens nothing when no step maps to a tool", async () => {
    const reply = await send({
      ...draftResult,
      draft: {
        ...draftResult.draft,
        steps: [{ kind: "tool", tool: "math_auditor_agent", parameters: {} }],
      },
    });

    expect(handleToolSelect).not.toHaveBeenCalled();
    expect(offerAutomationToBuilder).not.toHaveBeenCalled();
    expect(reply).toBe("chat.responses.draft_empty");
  });
});
