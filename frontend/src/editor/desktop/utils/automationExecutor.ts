import type { executeAutomationSequence as CoreExecuteAutomationSequence } from "@editor-core/utils/automationExecutor";
export {
  executeToolOperation,
  executeToolOperationWithPrefix,
  processMultiFileResponse,
} from "@editor-core/utils/automationExecutor";
import { getServerAutomationSession } from "@editor/services/serverAutomationSession";
import {
  submitServerPipeline,
  waitForServerPipeline,
  downloadServerPipelineOutput,
} from "@editor/services/serverPipeline";
import type { BackendPipelineStep } from "@editor/services/policyPipeline";
import type { ToolId } from "@editor/types/toolId";
import { ToolType } from "@editor/hooks/tools/shared/useToolOperation";
import { objectToFormData } from "@editor/hooks/tools/shared/toolApiMapping";
import { assertSignedPdfsEditable } from "@editor/services/pdfSessionUnlock";
import { toolIOFor } from "@editor/types/toolIO";

/** Desktop automation executes as one server pipeline, including locally available tools. */
export const executeAutomationSequence: typeof CoreExecuteAutomationSequence =
  async (
    automation,
    files,
    registry,
    onStepStart,
    onStepComplete,
    onStepError,
    signal,
  ) => {
    const session = await getServerAutomationSession();
    if (!automation.operations.length || !files.length)
      throw new Error("No pipeline inputs or steps");
    const assets: { key: string; file: Blob }[] = [];
    const steps: BackendPipelineStep[] = automation.operations.map(
      (operation, index) => {
        const config = registry[operation.operation as ToolId]?.operationConfig;
        if (!config) {
          throw new Error(
            `No server pipeline configuration for ${operation.operation}`,
          );
        }
        const params = { ...config.defaultParameters, ...operation.parameters };
        const endpoint =
          typeof config.endpoint === "function"
            ? config.endpoint(params)
            : config.endpoint;
        if (!endpoint)
          throw new Error(`No server endpoint for ${operation.operation}`);
        const form =
          config.toolType === ToolType.custom
            ? config.toApiParams && objectToFormData(config.toApiParams(params))
            : config.toolType === ToolType.multiFile
              ? config.buildFormData(params, files)
              : config.buildFormData(params, files[0]);
        if (!form)
          throw new Error(
            `No server parameter mapping for ${operation.operation}`,
          );
        const step: BackendPipelineStep = {
          operation: endpoint,
          parameters: {},
          fileParameters: {},
        };
        for (const [key, value] of form.entries()) {
          if (key === "fileInput" || key === "fileInput[]") continue;
          if (value instanceof Blob) {
            const assetKey = `step-${index}-${key}`;
            assets.push({ key: assetKey, file: value });
            step.fileParameters![key] = assetKey;
          } else {
            const previous = step.parameters[key];
            step.parameters[key] =
              previous === undefined
                ? value
                : [...(Array.isArray(previous) ? previous : [previous]), value];
          }
        }
        return step;
      },
    );
    let currentStep = -1;
    // The step a failure is shown on: the signed-PDF check blames the step that
    // would rewrite the file, then the step the server reports. Upload and
    // submit failures have no step, so the run view shows them under the list.
    let blamedStep = -1;
    try {
      for (const [index, step] of steps.entries()) {
        blamedStep = index;
        await assertSignedPdfsEditable(files, step.operation, false);
        const produces = toolIOFor(step.operation)?.produces;
        if (produces !== "PDF" && produces !== "PDF_ENCRYPTED") break;
      }
      blamedStep = -1;
      // Submitting starts a metered server run; a cancel before then must not.
      signal?.throwIfAborted();
      const runId = await submitServerPipeline(
        session,
        automation.name,
        steps,
        files,
        assets,
        signal,
      );
      // No endpoint cancels an ad-hoc server run, so cancelling stops waiting
      // for it and drops its outputs; the server still finishes the run.
      const run = await waitForServerPipeline(
        session,
        runId,
        (progress) => {
          const reportedStep = Math.min(progress.currentStep, steps.length - 1);
          while (currentStep < reportedStep) {
            if (currentStep >= 0) onStepComplete?.(currentStep, []);
            currentStep++;
            blamedStep = currentStep;
            onStepStart?.(
              currentStep,
              automation.operations[currentStep].operation,
            );
          }
        },
        signal,
      );
      const outputs: File[] = [];
      for (const output of run.outputs) {
        signal?.throwIfAborted();
        outputs.push(await downloadServerPipelineOutput(session, output));
      }
      onStepComplete?.(steps.length - 1, outputs);
      return outputs;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (blamedStep >= 0) {
        onStepError?.(
          blamedStep,
          error instanceof Error ? error.message : String(error),
        );
      }
      throw error;
    }
  };
