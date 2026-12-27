import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { useToolPanelSize } from "@editor/hooks/useToolPanelSize";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import { Select } from "@editor/ui/Select";
import {
  defaultParameters,
  useCheckAccessibilityParameters,
  type AccessibilityProfile,
} from "@editor/hooks/tools/checkAccessibility/useCheckAccessibilityParameters";
import {
  useCheckAccessibilityOperation,
  type CheckAccessibilityOperationHook,
} from "@editor/hooks/tools/checkAccessibility/useCheckAccessibilityOperation";
import { AccessibilityResults } from "@editor/components/tools/checkAccessibility/AccessibilityResults";
import { useAutoTagFonts } from "@editor/hooks/tools/checkAccessibility/useAutoTagFonts";
import type { FileId } from "@editor/types/file";
import { useReviewAvailable } from "@editor/tools/pdfTextEditor/hooks/useEditOrReview";
import { useNavigationState } from "@editor/contexts/NavigationContext";
import {
  reviewMode,
  useReviewMode,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import { reviewActionsSlot } from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";
import {
  ToolPanelFooter,
  ToolPanelFooterTarget,
} from "@editor/components/tools/ToolPanelFooter";

const PROFILE_OPTIONS: { value: AccessibilityProfile; label: string }[] = [
  { value: "ua1", label: "PDF/UA-1" },
  { value: "ua2", label: "PDF/UA-2 (PDF 2.0)" },
];

const PdfAccessibility = (props: BaseToolProps) => {
  const { t } = useTranslation();
  useToolPanelSize("lg");
  const base = useBaseTool(
    "checkAccessibility",
    useCheckAccessibilityParameters,
    useCheckAccessibilityOperation,
    props,
  );
  const operation = base.operation as CheckAccessibilityOperationHook;
  const [selectedFileId, setSelectedFileId] = useState<FileId | null>(null);
  const [reportFooter, setReportFooter] = useState<HTMLElement | null>(null);
  const hasFiles = base.selectedFiles.length > 0;
  const { reviewing, editingReadingOrder } = useReviewMode();
  useCheckWhenIdle(
    hasFiles,
    base.endpointEnabled,
    operation,
    base.handleExecute,
  );
  useReviewInViewer(hasFiles);
  useAutoTagFonts({
    results: operation.results,
    isLoading: operation.isLoading,
    errorMessage: operation.errorMessage,
    // A failed lookup never runs the check either, so it settles the same way.
    endpointEnabled: base.endpointLoading
      ? null
      : base.endpointEnabled === true,
  });

  return (
    <Stack gap="sm" p="sm" data-testid="check-accessibility">
      {!(reviewing && editingReadingOrder) && (
        <Select
          aria-label={t("checkAccessibility.steps.standard", "Standard")}
          options={PROFILE_OPTIONS}
          value={base.params.parameters.profile}
          onChange={(value) =>
            value &&
            base.params.updateParameter(
              "profile",
              value as AccessibilityProfile,
            )
          }
          allowDeselect={false}
          disabled={operation.isLoading}
          data-testid="check-accessibility-standard"
        />
      )}
      {!hasFiles && (
        <Text size="sm" c="dimmed">
          {t("checkAccessibility.noFiles", "Select a PDF to check it.")}
        </Text>
      )}
      {hasFiles && operation.errorMessage && !operation.isLoading && (
        <Button
          variant="secondary"
          onClick={() => void base.handleExecute()}
          data-testid="check-accessibility-submit"
        >
          {t("checkAccessibility.retry", "Check again")}
        </Button>
      )}
      {/* Mounted while there are files, not only while there is a report: a
          save clears the report a render before its re-check starts, and
          unmounting there would lose the manual checklist. */}
      {hasFiles && (
        <ToolPanelFooterTarget value={reportFooter}>
          <AccessibilityResults
            operation={operation}
            selectedFileId={selectedFileId}
            onSelectFile={setSelectedFileId}
          />
        </ToolPanelFooterTarget>
      )}
      {/* One footer, the review's Save under the report's actions. Owned here
          because the report's footer unmounts while a save is re-checked. */}
      <ToolPanelFooter>
        <div ref={setReportFooter} className="a11y-panel-footer__report" />
        <div
          ref={reviewActionsSlot.attach}
          className="a11y-actions a11y-panel-footer__review"
        />
      </ToolPanelFooter>
    </Stack>
  );
};

/**
 * Checks the selected files whenever the tool holds no report: on opening and after a
 * new selection, standard or saved version clears it. A failed run keeps its error.
 */
function useCheckWhenIdle(
  hasFiles: boolean,
  endpointEnabled: boolean | null,
  operation: CheckAccessibilityOperationHook,
  check: () => Promise<void>,
): void {
  const idle =
    hasFiles &&
    endpointEnabled === true &&
    !operation.isLoading &&
    operation.results.length === 0 &&
    !operation.errorMessage;
  useEffect(() => {
    if (idle) void check();
  }, [idle, check]);
}

/**
 * Opens the review while the viewer shows a file; elsewhere the tool checks every
 * selected file and the review waits for one to be opened.
 */
function useReviewInViewer(hasFiles: boolean): void {
  const { workbench } = useNavigationState();
  const available = useReviewAvailable();
  useEffect(() => {
    if (!available || !hasFiles || workbench !== "viewer") return;
    if (!reviewMode.get().reviewing)
      reviewMode.set({ reviewing: true, startAt: null });
  }, [available, hasFiles, workbench]);
}

const PdfAccessibilityTool = PdfAccessibility as ToolComponent;
PdfAccessibilityTool.tool = () => useCheckAccessibilityOperation;
PdfAccessibilityTool.getDefaultParameters = () => ({ ...defaultParameters });

export default PdfAccessibilityTool;
