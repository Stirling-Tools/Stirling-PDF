import React from "react";
import { Stack, Text } from "@mantine/core";
import {
  createToolSteps,
  ToolStepProvider,
} from "@editor/components/tools/shared/ToolStep";
import { ScopedOperationButton } from "@editor/components/tools/shared/ScopedOperationButton";
import { ToolOperationHook } from "@editor/hooks/tools/shared/useToolOperation";
import {
  ToolWorkflowTitle,
  ToolWorkflowTitleProps,
} from "@editor/components/tools/shared/ToolWorkflowTitle";
import { StirlingFile } from "@editor/types/fileContext";
import type { SidebarTooltipContent } from "@editor/types/tips";
import type { ExecuteDisabledReason } from "@editor/hooks/tools/shared/toolOperationTypes";
import classes from "@editor/components/tools/shared/createToolFlow.module.css";
import { ToolFileEligibility } from "@editor/contexts/ToolFileEligibilityContext";
import { purviewEnabled } from "@editor/services/purview";
import { PdfProtectionResult } from "@editor/components/tools/shared/PdfProtectionResult";

export interface FilesStepConfig {
  selectedFiles: StirlingFile[];
  isCollapsed?: boolean;
  minFiles?: number;
  onCollapsedClick?: () => void;
  isVisible?: boolean;
}

export interface MiddleStepConfig {
  title: string;
  isVisible?: boolean;
  isCollapsed?: boolean;
  onCollapsedClick?: () => void;
  content: React.ReactNode;
  tooltip?: SidebarTooltipContent;
}

export interface ExecuteButtonConfig {
  text: string;
  loadingText: string;
  onClick: () => Promise<void>;
  isVisible?: boolean;
  /**
   * Pass the raw endpoint-enabled flag from useEndpointEnabled / useBaseTool.
   * createToolFlow derives the correct disabled reason automatically.
   * Priority: endpointUnavailable > noFiles > invalidParams
   */
  endpointEnabled?: boolean | null;
  /**
   * Pass the result of params.validateParameters().
   * createToolFlow uses this to show the 'invalidParams' disabled reason.
   */
  paramsValid?: boolean;
  /**
   * Explicit disabled reason override — use when the automatic computation
   * from endpointEnabled + paramsValid is insufficient.
   */
  disabledReason?: ExecuteDisabledReason;
  /** Raw override for tools with fully custom disable logic (e.g. Compare, ShowJS). */
  disabled?: boolean;
  testId?: string;
  showCloudBadge?: boolean;
  /** Suppress the automatic "(this file)" / "(N files)" scope hints in the button text. */
  disableScopeHints?: boolean;
}

export interface ReviewStepConfig<TParams = unknown> {
  protectionSummary?: string | null;
  isVisible: boolean;
  operation: ToolOperationHook<TParams>;
  title: string;
  onFileClick?: (file: File) => void;
  onUndo?: () => void;
  /** Rendered above the results, for an outcome the files alone do not explain. */
  notice?: React.ReactNode;
  testId?: string;
}

export interface TitleConfig extends ToolWorkflowTitleProps {}

export interface ToolFlowConfig<TParams = unknown> {
  title?: TitleConfig;
  files: FilesStepConfig;
  steps: MiddleStepConfig[];
  // Optional preview content rendered between steps and the execute button
  preview?: React.ReactNode;
  executeButton?: ExecuteButtonConfig;
  /** Optional content rendered immediately below the execute button (e.g. contextual help). */
  belowExecuteButton?: React.ReactNode;
  review: ReviewStepConfig<TParams>;
  forceStepNumbers?: boolean;
}

/**
 * Creates a flexible tool flow with configurable steps and state management left to the tool.
 * Reduces boilerplate while allowing tools to manage their own collapse/expansion logic.
 */
export function createToolFlow<TParams = unknown>(
  config: ToolFlowConfig<TParams>,
) {
  const steps = createToolSteps();
  const protectionResult = (
    <PdfProtectionResult
      files={config.review.operation.files}
      summary={config.review.protectionSummary}
    />
  );

  return (
    <Stack gap="sm" p="sm">
      <ToolFileEligibility
        files={
          config.files.isVisible === false || config.review.isVisible
            ? null
            : config.files.selectedFiles
        }
      />
      {/* <Stack gap="sm" p="sm" h="100%" w="100%" style={{ overflow: 'auto' }}> */}
      <ToolStepProvider forceStepNumbers={config.forceStepNumbers}>
        {config.title && <ToolWorkflowTitle {...config.title} />}

        {/* Files Step */}
        {config.files.isVisible !== false &&
          steps.createFilesStep({
            selectedFiles: config.files.selectedFiles,
            isCollapsed: config.files.isCollapsed,
            minFiles: config.files.minFiles,
            onCollapsedClick: config.files.onCollapsedClick,
            showUnavailableFiles: !config.review.isVisible,
          })}

        {/* Middle Steps */}
        {config.steps.map((stepConfig) =>
          steps.create(
            stepConfig.title,
            {
              isVisible: stepConfig.isVisible,
              isCollapsed: stepConfig.isCollapsed,
              onCollapsedClick: stepConfig.onCollapsedClick,
              tooltip: stepConfig.tooltip,
            },
            stepConfig.content,
          ),
        )}

        {/* Preview (outside steps, above execute button).
            Hide when review is visible or when no files are selected. */}
        {!config.review.isVisible &&
          (config.files.selectedFiles?.length ?? 0) > 0 &&
          config.preview}

        {/* Execute Button */}
        {config.executeButton &&
          config.executeButton.isVisible !== false &&
          (() => {
            const eb = config.executeButton;
            const hasFiles =
              (config.files.selectedFiles?.length ?? 0) >=
              (config.files.minFiles ?? 1);
            // Compute the disabled reason from structured fields; explicit disabledReason wins if set.
            const effectiveDisabledReason: ExecuteDisabledReason =
              eb.disabledReason !== undefined
                ? eb.disabledReason
                : eb.endpointEnabled === false
                  ? "endpointUnavailable"
                  : !hasFiles
                    ? "noFiles"
                    : eb.paramsValid === false
                      ? "invalidParams"
                      : null;
            // Pin the action only while it is the last thing in the flow; with a
            // review below it, a sticky footer would float over the results.
            return (
              <div
                className={
                  config.review.isVisible ? undefined : classes.executeFooter
                }
              >
                <ScopedOperationButton
                  selectedFiles={config.files.selectedFiles ?? []}
                  disableScopeHints={eb.disableScopeHints}
                  onClick={eb.onClick}
                  isLoading={config.review.operation.isLoading}
                  disabled={eb.disabled}
                  disabledReason={effectiveDisabledReason}
                  loadingText={eb.loadingText}
                  submitText={eb.text}
                  showCloudBadge={
                    eb.showCloudBadge ??
                    config.review.operation.willUseCloud ??
                    false
                  }
                  data-testid={eb.testId}
                  data-tour="run-button"
                />
                {config.belowExecuteButton}
              </div>
            );
          })()}

        {!config.review.isVisible && config.review.operation.errorMessage && (
          <Text role="alert" size="sm" c="var(--c-danger)">
            {config.review.operation.errorMessage}
          </Text>
        )}

        {/* Review Step */}
        {config.review.isVisible && !purviewEnabled() && protectionResult}
        {steps.createReviewStep({
          isVisible: config.review.isVisible,
          operation: config.review.operation,
          title: config.review.title,
          onFileClick: config.review.onFileClick,
          onUndo: config.review.onUndo,
          notice: purviewEnabled() ? (
            <>
              {protectionResult}
              {config.review.notice}
            </>
          ) : (
            config.review.notice
          ),
        })}
      </ToolStepProvider>
    </Stack>
  );
}
