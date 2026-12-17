import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useState } from "react";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { useAdjustContrastParameters } from "@editor/hooks/tools/adjustContrast/useAdjustContrastParameters";
import { useAdjustContrastOperation } from "@editor/hooks/tools/adjustContrast/useAdjustContrastOperation";
import AdjustContrastBasicSettings from "@editor/components/tools/adjustContrast/AdjustContrastBasicSettings";
import AdjustContrastColorSettings from "@editor/components/tools/adjustContrast/AdjustContrastColorSettings";
import AdjustContrastPreview from "@editor/components/tools/adjustContrast/AdjustContrastPreview";
import { useAccordionSteps } from "@editor/hooks/tools/shared/useAccordionSteps";
import NavigationArrows from "@editor/components/shared/filePreview/NavigationArrows";
import ToolTimingPanel from "@editor/components/tools/shared/ToolTimingPanel";
import { onTiming, type ToolTiming } from "@editor/services/toolTiming";

const AdjustContrast = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool(
    "adjustContrast",
    useAdjustContrastParameters,
    useAdjustContrastOperation,
    props,
  );

  enum Step {
    NONE = "none",
    BASIC = "basic",
    COLORS = "colors",
  }
  const accordion = useAccordionSteps<Step>({
    noneValue: Step.NONE,
    initialStep: Step.BASIC,
    stateConditions: { hasFiles: base.hasFiles, hasResults: base.hasResults },
    afterResults: base.handleSettingsReset,
  });

  const [timing, setTiming] = useState<ToolTiming | null>(null);
  useEffect(() => onTiming("adjustColors", "typescript", setTiming), []);
  useEffect(() => {
    if (!base.hasResults) setTiming(null);
  }, [base.hasResults]);

  // Track which selected file is being previewed. Clamp when selection changes.
  const [previewIndex, setPreviewIndex] = useState(0);
  const totalSelected = base.selectedFiles.length;

  useEffect(() => {
    if (previewIndex >= totalSelected) {
      setPreviewIndex(Math.max(0, totalSelected - 1));
    }
  }, [totalSelected, previewIndex]);

  const currentFile = useMemo(() => {
    return totalSelected > 0 ? base.selectedFiles[previewIndex] : null;
  }, [base.selectedFiles, previewIndex, totalSelected]);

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
        title: t("adjustContrast.adjustColors", "Colors"),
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
        title: t("toolTiming.title", "Timing"),
        isVisible: base.hasResults && timing !== null,
        isCollapsed: false,
        content: timing ? <ToolTimingPanel timing={timing} /> : null,
      },
    ],
    preview: (
      <div>
        <NavigationArrows
          onPrevious={handlePrev}
          onNext={handleNext}
          disabled={totalSelected <= 1}
        >
          <div style={{ width: "100%" }}>
            <AdjustContrastPreview
              file={currentFile || null}
              parameters={base.params.parameters}
            />
          </div>
        </NavigationArrows>
        {totalSelected > 1 && (
          <div
            style={{
              textAlign: "center",
              marginTop: 8,
              fontSize: 12,
              color: "var(--text-color-muted)",
            }}
          >
            {t("common.nOfTotal", "{{current}} of {{total}}", {
              current: previewIndex + 1,
              total: totalSelected,
            })}
          </div>
        )}
      </div>
    ),
    executeButton: {
      text: t("adjustContrast.confirm", "Apply Adjustments"),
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

export default AdjustContrast as ToolComponent;
