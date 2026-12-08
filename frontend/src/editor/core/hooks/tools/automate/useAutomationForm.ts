import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  AutomationConfig,
  AutomationMode,
  AutomationOperation,
  AutomationTool,
} from "@editor/types/automation";
import { ToolRegistry } from "@editor/data/toolsTaxonomy";
import type { ToolId } from "@editor/types/toolId";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import {
  defaultToolParams,
  paramsOverDefaults,
  resolveToolDefaults,
  toolParamsNeedConfiguring,
} from "@editor/hooks/tools/shared/toolAutomation";

interface UseAutomationFormProps {
  mode: AutomationMode;
  existingAutomation?: AutomationConfig;
  toolRegistry: Partial<ToolRegistry>;
}

/** Why Save is unavailable, in the order the user should fix it. */
export type SaveBlocker =
  | { kind: "name" }
  | { kind: "noSteps" }
  | { kind: "stepNoTool"; index: number }
  | { kind: "stepNeedsConfiguration"; index: number };

interface FormSnapshot {
  name: string;
  description: string;
  icon: string;
  steps: AutomationTool[];
}

let stepIdCounter = 0;
function newStepId(): string {
  stepIdCounter += 1;
  return `step-${Date.now()}-${stepIdCounter}`;
}

function emptyStep(): AutomationTool {
  return { id: newStepId(), operation: "", parameters: {} };
}

function buildInitialSnapshot(
  mode: AutomationMode,
  existingAutomation: AutomationConfig | undefined,
  toolRegistry: Partial<ToolRegistry>,
): FormSnapshot {
  if (mode === AutomationMode.CREATE || !existingAutomation) {
    return {
      name: "",
      description: "",
      // A saved entry always carries a valid icon key, so the picker and the
      // saved row agree on what the user chose.
      icon: "SettingsIcon",
      steps: [emptyStep()],
    };
  }
  return {
    name: existingAutomation.name || "",
    description: existingAutomation.description || "",
    icon: existingAutomation.icon || "SettingsIcon",
    steps: (existingAutomation.operations || []).map((op) => {
      const operation = typeof op === "string" ? op : op.operation;
      const saved = typeof op === "object" ? op.parameters || {} : {};
      return {
        id: newStepId(),
        operation,
        parameters: paramsOverDefaults(
          operation as ToolId,
          saved,
          toolRegistry,
        ),
      };
    }),
  };
}

function toOperations(steps: AutomationTool[]): AutomationOperation[] {
  return steps
    .filter((step) => step.operation !== "")
    .map((step) => ({
      operation: step.operation,
      parameters: step.parameters || {},
    }));
}

function comparable(snapshot: FormSnapshot): string {
  return JSON.stringify({
    name: snapshot.name.trim(),
    description: snapshot.description.trim(),
    icon: snapshot.icon,
    operations: toOperations(snapshot.steps),
  });
}

/**
 * Builder form state. Seeded once on mount from `existingAutomation`, so the
 * caller remounts (keys) the builder to start a new session. Empty step slots
 * are dropped on save rather than blocking it.
 */
export function useAutomationForm({
  mode,
  existingAutomation,
  toolRegistry,
}: UseAutomationFormProps) {
  const { i18n } = useTranslation();
  const { config: appConfig } = useAppConfig();
  const queryClient = useQueryClient();
  const [initial] = useState(() =>
    buildInitialSnapshot(mode, existingAutomation, toolRegistry),
  );
  const [automationName, setAutomationName] = useState(initial.name);
  const [automationDescription, setAutomationDescription] = useState(
    initial.description,
  );
  const [automationIcon, setAutomationIcon] = useState(initial.icon);
  const [steps, setSteps] = useState<AutomationTool[]>(initial.steps);
  // Steps whose tool "Change tool" cleared. Unlike a fresh slot, which is dropped
  // on save, these block saving until a tool is picked or the step is removed,
  // so a configured step is never lost silently.
  // The tool and settings a step had before "Change tool", so picking the same
  // tool again keeps its settings instead of resetting them to defaults.
  const replacedTools = useRef(
    new Map<
      string,
      { operation: string; parameters: Record<string, unknown> }
    >(),
  );
  const [clearedStepIds, setClearedStepIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const addStep = useCallback((): string => {
    const step = emptyStep();
    setSteps((prev) => [...prev, step]);
    return step.id;
  }, []);

  const removeStep = useCallback((index: number) => {
    setSteps((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const moveStep = useCallback((index: number, delta: -1 | 1) => {
    setSteps((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }, []);

  const setStepTool = useCallback(
    (index: number, operation: string) => {
      const id = steps[index]?.id;
      const replaced = id ? replacedTools.current.get(id) : undefined;
      if (id) replacedTools.current.delete(id);
      const keepsSettings = replaced?.operation === operation;
      const parameters = keepsSettings
        ? replaced.parameters
        : defaultToolParams(operation as ToolId, toolRegistry);
      setSteps((prev) =>
        prev.map((step, i) =>
          i === index ? { ...step, operation, parameters } : step,
        ),
      );
      if (keepsSettings || !id) return;
      // Fill in defaults the tool resolves from the server or browser, so it
      // reads as configured without its settings being opened.
      void resolveToolDefaults(operation as ToolId, toolRegistry, {
        appConfig,
        language: i18n.language,
        queryClient,
      }).then((resolved) => {
        if (Object.keys(resolved).length === 0) return;
        // Only a step still holding the exact object it was picked with: an
        // edit or another pick since then is the user's choice and outranks a
        // late lookup.
        setSteps((prev) =>
          prev.map((step) =>
            step.id === id && step.parameters === parameters
              ? { ...step, parameters: { ...parameters, ...resolved } }
              : step,
          ),
        );
      });
    },
    [steps, toolRegistry, appConfig, i18n.language, queryClient],
  );

  const setStepParameter = useCallback(
    (index: number, key: string, value: unknown) => {
      setSteps((prev) =>
        prev.map((step, i) =>
          i === index
            ? {
                ...step,
                parameters: { ...(step.parameters ?? {}), [key]: value },
              }
            : step,
        ),
      );
    },
    [],
  );

  const clearStepTool = useCallback(
    (index: number) => {
      const step = steps[index];
      const id = step?.id;
      if (step?.operation) {
        replacedTools.current.set(step.id, {
          operation: step.operation,
          parameters: step.parameters ?? {},
        });
      }
      if (id) setClearedStepIds((prev) => new Set(prev).add(id));
      setSteps((prev) =>
        prev.map((step, i) =>
          i === index ? { ...step, operation: "", parameters: {} } : step,
        ),
      );
    },
    [steps],
  );

  const stepReady = useCallback(
    (step: AutomationTool) =>
      step.operation !== "" &&
      !toolParamsNeedConfiguring(
        step.operation as ToolId,
        step.parameters ?? {},
        toolRegistry,
      ),
    [toolRegistry],
  );

  const saveBlocker = useMemo((): SaveBlocker | null => {
    if (automationName.trim() === "") return { kind: "name" };
    const clearedIndex = steps.findIndex(
      (step) => step.operation === "" && clearedStepIds.has(step.id),
    );
    if (clearedIndex >= 0) return { kind: "stepNoTool", index: clearedIndex };
    if (!steps.some((step) => step.operation !== "")) {
      return { kind: "noSteps" };
    }
    const index = steps.findIndex(
      (step) => step.operation !== "" && !stepReady(step),
    );
    if (index >= 0) return { kind: "stepNeedsConfiguration", index };
    return null;
  }, [automationName, steps, stepReady, clearedStepIds]);

  const isDirty = useMemo(
    () =>
      comparable({
        name: automationName,
        description: automationDescription,
        icon: automationIcon,
        steps,
      }) !== comparable(initial),
    [automationName, automationDescription, automationIcon, steps, initial],
  );

  const buildAutomationData = useCallback(
    () => ({
      name: automationName.trim(),
      description: automationDescription.trim(),
      icon: automationIcon,
      operations: toOperations(steps),
    }),
    [automationName, automationDescription, automationIcon, steps],
  );

  return {
    automationName,
    setAutomationName,
    automationDescription,
    setAutomationDescription,
    automationIcon,
    setAutomationIcon,
    steps,
    addStep,
    removeStep,
    moveStep,
    setStepTool,
    setStepParameter,
    clearStepTool,
    stepReady,
    saveBlocker,
    isDirty,
    buildAutomationData,
  };
}
