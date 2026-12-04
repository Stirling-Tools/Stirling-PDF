import { describe, expect, test } from "vitest";
import {
  SubcategoryId,
  ToolCategoryId,
  type ToolRegistry,
  type ToolRegistryEntry,
} from "@editor/data/toolsTaxonomy";
import { asRegistryConfig } from "@editor/hooks/tools/shared/toolOperationTypes";
import { compressOperationConfig } from "@editor/hooks/tools/compress/useCompressOperation";
import { addWatermarkOperationConfig } from "@editor/hooks/tools/addWatermark/useAddWatermarkOperation";
import {
  agentDraftToAutomation,
  type AgentDraft,
} from "@editor/components/chat/agentDraftAutomation";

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

const registry: Partial<ToolRegistry> = {
  compress: entry({
    name: "Compress",
    operationConfig: asRegistryConfig(compressOperationConfig),
  }),
  watermark: entry({
    name: "Add Watermark",
    operationConfig: asRegistryConfig(addWatermarkOperationConfig),
  }),
};

function draft(steps: AgentDraft["steps"]): AgentDraft {
  return {
    name: "Shrink and mark",
    description: "Compresses then watermarks.",
    objective: "Prepare documents for sharing.",
    steps,
  };
}

const compressStep = {
  kind: "tool" as const,
  tool: "/api/v1/misc/compress-pdf",
  parameters: { optimizeLevel: 7, grayscale: false },
};
const watermarkStep = {
  kind: "tool" as const,
  tool: "/api/v1/security/add-watermark",
  parameters: {
    watermarkType: "text",
    watermarkText: "CONFIDENTIAL",
    opacity: 0.3,
  },
};

describe("agentDraftToAutomation", () => {
  test("maps each endpoint to its tool and backend parameters to the tool's settings", () => {
    const { automation, stepNames, skippedSteps } = agentDraftToAutomation(
      draft([compressStep, watermarkStep]),
      registry,
    );

    expect(automation.name).toBe("Shrink and mark");
    expect(automation.description).toBe("Compresses then watermarks.");
    expect(automation.operations.map((op) => op.operation)).toEqual([
      "compress",
      "watermark",
    ]);
    expect(automation.operations[0].parameters).toMatchObject({
      compressionLevel: 7,
      compressionMethod: "quality",
    });
    expect(automation.operations[1].parameters).toMatchObject({
      watermarkType: "text",
      watermarkText: "CONFIDENTIAL",
      opacity: 30,
    });
    expect(stepNames).toEqual(["Compress", "Add Watermark"]);
    expect(skippedSteps).toEqual([]);
  });

  test("fills settings the draft leaves out from the tool's defaults", () => {
    const { automation } = agentDraftToAutomation(
      draft([{ ...compressStep, parameters: { optimizeLevel: 3 } }]),
      registry,
    );

    expect(automation.operations[0].parameters).toEqual({
      ...compressOperationConfig.defaultParameters,
      compressionLevel: 3,
      compressionMethod: "quality",
    });
  });

  test("skips and reports steps Automate cannot run", () => {
    const { automation, skippedSteps } = agentDraftToAutomation(
      draft([
        {
          kind: "ai_tool",
          title: "Summarise",
          description: "Write a summary.",
          tool: "/api/v1/ai/summarise",
          instruction: "Summarise the document.",
        },
        compressStep,
        { kind: "tool", tool: "math_auditor_agent", parameters: {} },
      ]),
      registry,
    );

    expect(automation.operations.map((op) => op.operation)).toEqual([
      "compress",
    ]);
    expect(skippedSteps).toEqual(["Summarise", "math_auditor_agent"]);
  });

  test("skips a tool that opts out of automation", () => {
    const { automation, skippedSteps } = agentDraftToAutomation(
      draft([compressStep]),
      {
        compress: entry({
          name: "Compress",
          operationConfig: asRegistryConfig(compressOperationConfig),
          supportsAutomate: false,
        }),
      },
    );

    expect(automation.operations).toEqual([]);
    expect(skippedSteps).toEqual(["/api/v1/misc/compress-pdf"]);
  });
});
