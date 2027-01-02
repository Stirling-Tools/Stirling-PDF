import { useCallback, useState } from "react";
import { Stack } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import CropSettings from "@editor/components/tools/crop/CropSettings";
import { useCropParameters } from "@editor/hooks/tools/crop/useCropParameters";
import { useCropOperation } from "@editor/hooks/tools/crop/useCropOperation";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { useResetOnSelectionChange } from "@editor/hooks/tools/shared/useResetOnSelectionChange";
import { useCropTooltips } from "@editor/components/tooltips/useCropTooltips";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import { AutoCropAllPages } from "@editor/components/tools/crop/AutoCropAllPages";
import { useAutoCropOperation } from "@editor/hooks/tools/autoCrop/useAutoCropOperation";
import { DEFAULT_AUTO_CROP_OPTIONS } from "@editor/services/autoCropService";
import type { ToolOperationHook } from "@editor/hooks/tools/shared/useToolOperation";

const Crop = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool("crop", useCropParameters, useCropOperation, props);

  const tooltips = useCropTooltips();

  // Auto crop is its own operation beside the manual crop; whichever ran last
  // owns the review step.
  const autoCrop = useAutoCropOperation();
  const [autoCropOptions, setAutoCropOptions] = useState(
    DEFAULT_AUTO_CROP_OPTIONS,
  );
  const autoCropHasResults =
    autoCrop.files.length > 0 || autoCrop.downloadUrl !== null;
  const hasResults = base.hasResults || autoCropHasResults;
  const showAutoCrop =
    autoCropHasResults || autoCrop.isLoading || !!autoCrop.errorMessage;
  // The review step reads only status and results, which both share.
  const reviewed = (
    showAutoCrop ? autoCrop : base.operation
  ) as ToolOperationHook<unknown>;

  const selection = base.selectedFiles
    .map((file) => file.fileId)
    .sort()
    .join(",");
  useResetOnSelectionChange(selection, autoCropHasResults, () => {
    autoCrop.resetResults();
    props.onPreviewFile?.(null);
  });

  const busy = base.operation.isLoading || autoCrop.isLoading;

  const runAutoCrop = useCallback(async () => {
    if (!base.hasFiles || busy) return;
    base.operation.resetResults();
    await autoCrop.executeOperation(autoCropOptions, base.selectedFiles);
  }, [
    autoCrop,
    autoCropOptions,
    base.hasFiles,
    base.operation,
    base.selectedFiles,
    busy,
  ]);

  const resetSettings = useCallback(() => {
    autoCrop.resetResults();
    base.handleSettingsReset();
  }, [autoCrop, base.handleSettingsReset]);

  const undo = useCallback(async () => {
    if (!autoCropHasResults) return base.handleUndo();
    await autoCrop.undoOperation();
    props.onPreviewFile?.(null);
  }, [autoCropHasResults, autoCrop, base.handleUndo, props.onPreviewFile]);

  return createToolFlow({
    files: {
      selectedFiles: base.selectedFiles,
      isCollapsed: hasResults,
      minFiles: 1,
    },
    steps: [
      {
        title: t("crop.steps.selectArea", "Select Crop Area"),
        isCollapsed: !base.hasFiles || hasResults,
        onCollapsedClick: hasResults ? resetSettings : undefined,
        tooltip: tooltips,
        content: (
          <Stack gap="md">
            <AutoCropAllPages
              options={autoCropOptions}
              onOptionsChange={setAutoCropOptions}
              running={autoCrop.isLoading}
              disabled={!base.hasFiles || base.operation.isLoading}
              onRun={() => void runAutoCrop()}
            />
            <CropSettings
              parameters={base.params}
              disabled={base.endpointLoading}
            />
          </Stack>
        ),
      },
    ],
    executeButton: {
      text: t("crop.submit", "Apply Crop"),
      loadingText: t("loading"),
      onClick: async () => {
        if (busy) return;
        autoCrop.resetResults();
        await base.handleExecute();
      },
      isVisible: !hasResults,
      endpointEnabled: base.endpointEnabled,
      paramsValid: base.params.validateParameters(),
    },
    review: {
      isVisible: hasResults,
      operation: reviewed,
      title: t("crop.results.title", "Crop Results"),
      onFileClick: base.handleThumbnailClick,
      onUndo: undo,
    },
  });
};

export default Crop as ToolComponent;
