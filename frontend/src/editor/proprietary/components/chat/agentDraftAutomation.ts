import {
  getToolSupportsAutomate,
  type ToolRegistry,
} from "@editor/data/toolsTaxonomy";
import { deserializeToolStep } from "@editor/hooks/tools/shared/toolAutomation";
import type {
  AutomationConfig,
  AutomationOperation,
} from "@editor/types/automation";
import { generateId } from "@editor/utils/generateId";

/** A step of {@link AgentDraft}; mirrors `AgentSpecStep` in engine/src/stirling/contracts/agent_specs.py. */
export type AgentDraftStep =
  | {
      kind: "tool";
      /** Backend endpoint path, e.g. `/api/v1/misc/compress-pdf`. */
      tool: string;
      /** The endpoint's backend request model. */
      parameters: Record<string, unknown>;
    }
  | {
      kind: "ai_tool";
      title: string;
      description: string;
      tool: string;
      instruction: string;
    };

/** An automation the AI engine drafted; mirrors `AgentDraft` in engine/src/stirling/contracts/agent_drafts.py. */
export interface AgentDraft {
  name: string;
  description: string;
  objective: string;
  steps: AgentDraftStep[];
}

export interface DraftedAutomation {
  /** Unsaved: the builder saves it as a new automation only when the user confirms. */
  automation: AutomationConfig;
  /** Each tool step's display name, in order. */
  stepNames: string[];
  /** Draft steps Automate cannot run, by tool title or endpoint path. */
  skippedSteps: string[];
}

/**
 * Turns an engine draft into Automate steps. A tool step maps to the registry tool that owns its
 * endpoint, with its backend parameters converted to that tool's settings by the tool's own
 * `fromApiParams`. Steps with no automatable tool (AI-instruction steps, endpoints the frontend
 * does not model) are skipped and reported rather than guessed at.
 */
export function agentDraftToAutomation(
  draft: AgentDraft,
  registry: Partial<ToolRegistry>,
): DraftedAutomation {
  const operations: AutomationOperation[] = [];
  const stepNames: string[] = [];
  const skippedSteps: string[] = [];
  for (const step of draft.steps) {
    if (step.kind !== "tool") {
      skippedSteps.push(step.title);
      continue;
    }
    const working = deserializeToolStep(
      { operation: step.tool, parameters: step.parameters ?? {} },
      registry,
    );
    const entry = working.toolId ? registry[working.toolId] : undefined;
    if (!working.toolId || !entry || !getToolSupportsAutomate(entry)) {
      skippedSteps.push(step.tool);
      continue;
    }
    operations.push({ operation: working.toolId, parameters: working.params });
    stepNames.push(entry.name);
  }
  const now = new Date().toISOString();
  return {
    automation: {
      id: `ai-draft-${generateId()}`,
      name: draft.name,
      description: draft.description,
      icon: "SettingsIcon",
      operations,
      createdAt: now,
      updatedAt: now,
    },
    stepNames,
    skippedSteps,
  };
}
