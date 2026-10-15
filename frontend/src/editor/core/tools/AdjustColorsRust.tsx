import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useState } from "react";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { useAdjustColorsRustParameters } from "@editor/hooks/tools/adjustColorsRust/useAdjustColorsRustParameters";
import { useAdjustColorsRustOperation } from "@editor/hooks/tools/adjustColorsRust/useAdjustColorsRustOperation";
import AdjustContrastBasicSettings from "@editor/components/tools/adjustContrast/AdjustContrastBasicSettings";
import AdjustContrastColorSettings from "@editor/components/tools/adjustContrast/AdjustContrastColorSettings";
import AdjustContrastPreview from "@editor/components/tools/adjustContrast/AdjustContrastPreview";
import ProcessOnServerSetting from "@editor/components/tools/shared/ProcessOnServerSetting";
import { adjustPreviewWithRust } from "@editor/components/tools/adjustColorsRust/adjustPreviewWithRust";
import ToolTimingPanel from "@editor/components/tools/shared/ToolTimingPanel";
import { onTiming, type ToolTiming } from "@editor/services/toolTiming";
import { useAccordionSteps } from "@editor/hooks/tools/shared/useAccordionSteps";
import NavigationArrows from "@editor/components/shared/filePreview/NavigationArrows";

enum Step {
  NONE = "none",
  BASIC = "basic",
  COLORS = "colors",
  PROCESSING = "processing",
}

/**
 * Adjust Colors/Contrast backed by the shared Rust code, beside the TS tool for
 * comparison. The preview always runs the Rust wasm; the output runs it in the
 * browser or natively on the server.
 */
const AdjustColorsRust = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool(
    "adjustColorsRust",
    useAdjustColorsRustParameters,
    useAdjustColorsRustOperation,
    props,
  );

  const accordion = useAccordionSteps<Step>({
    noneValue: Step.NONE,
    initialStep: Step.BASIC,
    stateConditions: { hasFiles: base.hasFiles, hasResults: base.hasResults },
    afterResults: base.handleSettingsReset,
  });

  const [timing, setTiming] = useState<ToolTiming | null>(null);
  useEffect(() => onTiming("adjustColors", "rust", setTiming), []);
  useEffect(() => {
    if (!base.hasResults) setTiming(null);
  }, [base.hasResults]);

  const [previewIndex, setPreviewIndex] = useState(0);
  const totalSelected = base.selectedFiles.length;

  useEffect(() => {
    if (previewIndex >= totalSelected) {
      setPreviewIndex(Math.max(0, totalSelected - 1));
    }
  }, [totalSelected, previewIndex]);

  const currentFile = useMemo(
    () => (totalSelected > 0 ? base.selectedFiles[previewIndex] : null),
    [base.selectedFiles, previewIndex, totalSelected],
  );

  const handlePrev = () => setPreviewIndex((i) => Math.max(0, i - 1));
  const handleNext = () =>
    setPreviewIndex((i) => Math.min(totalSelected - 1, i + 1));

  return createToolFlow({
    files: {
      selectedFiles: base.selectedFiles,
      isCollapsed: base.hasResults,
    },
    steps: [
      {
        title: t("adjustContrast.basic", "Basic Adjustments"),
        isCollapsed: accordion.getCollapsedState(Step.BASIC),
        onCollapsedClick: () => accordion.handleStepToggle(Step.BASIC),
        content: (
          <AdjustContrastBasicSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
          />
        ),
      },
      {
        title: t("adjustContrast.adjustColors", "Adjust Colors"),
        isCollapsed: accordion.getCollapsedState(Step.COLORS),
        onCollapsedClick: () => accordion.handleStepToggle(Step.COLORS),
        content: (
          <AdjustContrastColorSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            disabled={base.endpointLoading}
          />
        ),
      },
      {
        title: t("rustTools.processing", "Processing"),
        isCollapsed: accordion.getCollapsedState(Step.PROCESSING),
        onCollapsedClick: () => accordion.handleStepToggle(Step.PROCESSING),
        content: (
          <ProcessOnServerSetting
            processOnServer={base.params.parameters.processOnServer}
            onChange={(value) =>
              base.params.updateParameter("processOnServer", value)
            }
            disabled={base.endpointLoading}
          />
        ),
      },
      {
        title: t("toolTiming.title", "Timing"),
        isVisible: base.hasResults && timing !== null,
        isCollapsed: false,
        content: timing ? <ToolTimingPanel timing={timing} /> : null,
      },
    ],
    preview: (
      <NavigationArrows
        onPrevious={handlePrev}
        onNext={handleNext}
        disabled={totalSelected <= 1}
      >
        <div style={{ width: "100%" }}>
          <AdjustContrastPreview
            file={currentFile}
            parameters={base.params.parameters}
            adjust={adjustPreviewWithRust}
          />
        </div>
      </NavigationArrows>
    ),
    executeButton: {
      text: t("adjustContrast.confirm", "Confirm"),
      isVisible: !base.hasResults,
      loadingText: t("loading"),
      onClick: base.handleExecute,
      paramsValid: true,
    },
    review: {
      isVisible: base.hasResults,
      operation: base.operation,
      title: t("adjustContrast.results.title", "Adjusted PDF"),
      onFileClick: base.handleThumbnailClick,
      onUndo: base.handleUndo,
    },
    forceStepNumbers: true,
  });
};

export default AdjustColorsRust as ToolComponent;
