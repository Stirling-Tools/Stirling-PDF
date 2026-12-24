import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import {
  useValidateSignatureParameters,
  defaultParameters,
} from "@editor/hooks/tools/validateSignature/useValidateSignatureParameters";
import ValidateSignatureSettings from "@editor/components/tools/validateSignature/ValidateSignatureSettings";
import ValidateSignatureResults from "@editor/components/tools/validateSignature/ValidateSignatureResults";
import {
  useValidateSignatureOperation,
  ValidateSignatureOperationHook,
} from "@editor/hooks/tools/validateSignature/useValidateSignatureOperation";
import ValidateSignatureReportView from "@editor/components/tools/validateSignature/ValidateSignatureReportView";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import {
  useNavigationActions,
  useNavigationState,
} from "@editor/contexts/NavigationContext";
import type { SignatureValidationReportData } from "@editor/types/validateSignature";
import { useFileSelector } from "@editor/contexts/file/fileHooks";
import { getPdfAccess } from "@editor/services/pdfAccessService";

const ValidateSignature = (props: BaseToolProps) => {
  const { t } = useTranslation();
  const { actions: navigationActions } = useNavigationActions();
  const navigationState = useNavigationState();
  const {
    registerCustomWorkbenchView,
    unregisterCustomWorkbenchView,
    setCustomWorkbenchViewData,
    clearCustomWorkbenchViewData,
  } = useToolWorkflow();

  const REPORT_VIEW_ID = "validateSignatureReport";
  const REPORT_WORKBENCH_ID = "custom:validateSignatureReport" as const;
  const reportIcon = useMemo(() => <Icon name="file-pdf" size={20} />, []);

  const base = useBaseTool(
    "validateSignature",
    useValidateSignatureParameters,
    useValidateSignatureOperation,
    props,
  );

  // Session-unlocked files send their stored password; only files without one need it typed.
  const needsPassword = useFileSelector((s) =>
    base.selectedFiles.some(
      (file) =>
        s.files.byId[file.fileId]?.processedFile?.isEncrypted === true &&
        !getPdfAccess(file)?.password,
    ),
  );

  const operation = base.operation as ValidateSignatureOperationHook;
  const hasResults = operation.results.length > 0;
  const showResultsStep =
    hasResults || base.operation.isLoading || !!base.operation.errorMessage;

  useEffect(() => {
    registerCustomWorkbenchView({
      id: REPORT_VIEW_ID,
      workbenchId: REPORT_WORKBENCH_ID,
      label: t("validateSignature.report.shortTitle", "Signature Report"),
      icon: reportIcon,
      component: ValidateSignatureReportView,
    });

    return () => {
      clearCustomWorkbenchViewData(REPORT_VIEW_ID);
      unregisterCustomWorkbenchView(REPORT_VIEW_ID);
    };
  }, [
    clearCustomWorkbenchViewData,
    registerCustomWorkbenchView,
    reportIcon,
    t,
    unregisterCustomWorkbenchView,
  ]);

  const reportData = useMemo<SignatureValidationReportData | null>(() => {
    if (operation.results.length === 0) {
      return null;
    }

    const generatedAt = operation.results[0].summaryGeneratedAt ?? Date.now();

    return {
      generatedAt,
      entries: operation.results,
    };
  }, [operation.results]);

  // Track last time we auto-navigated to the report so we don't override
  // the user's manual tab change. Only navigate when a new report is generated.
  const lastReportGeneratedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (reportData) {
      setCustomWorkbenchViewData(REPORT_VIEW_ID, reportData);

      const generatedAt = reportData.generatedAt ?? null;
      const isNewReport =
        generatedAt && generatedAt !== lastReportGeneratedAtRef.current;

      if (isNewReport) {
        lastReportGeneratedAtRef.current = generatedAt;
        if (
          navigationState.selectedTool === "validateSignature" &&
          navigationState.workbench !== REPORT_WORKBENCH_ID
        ) {
          navigationActions.setWorkbench(REPORT_WORKBENCH_ID);
        }
      }
    } else {
      clearCustomWorkbenchViewData(REPORT_VIEW_ID);
      lastReportGeneratedAtRef.current = null;
    }
  }, [
    clearCustomWorkbenchViewData,
    navigationActions,
    navigationState.selectedTool,
    navigationState.workbench,
    reportData,
    setCustomWorkbenchViewData,
  ]);

  return createToolFlow({
    files: {
      selectedFiles: base.selectedFiles,
      isCollapsed: hasResults,
    },
    steps: [
      {
        title: t("validateSignature.settings.title", "Settings"),
        isCollapsed: base.settingsCollapsed,
        onCollapsedClick: base.settingsCollapsed
          ? base.handleSettingsReset
          : undefined,
        content: (
          <ValidateSignatureSettings
            parameters={base.params.parameters}
            onParameterChange={base.params.updateParameter}
            showPassword={needsPassword}
            disabled={base.operation.isLoading || base.endpointLoading}
          />
        ),
      },
      {
        title: t("validateSignature.results", "Validation Results"),
        isVisible: showResultsStep,
        isCollapsed: false,
        content: (
          <ValidateSignatureResults
            operation={operation}
            results={operation.results}
            isLoading={base.operation.isLoading}
            errorMessage={base.operation.errorMessage}
            reportAvailable={Boolean(reportData)}
          />
        ),
      },
    ],
    executeButton: {
      text: t("validateSignature.submit", "Validate Signatures"),
      loadingText: t("loading", "Loading..."),
      onClick: base.handleExecute,
      endpointEnabled: base.endpointEnabled,
      paramsValid: base.params.validateParameters(),
      isVisible: true,
    },
    review: {
      isVisible: false,
      operation: base.operation,
      title: t("validateSignature.results", "Validation Results"),
      onUndo: base.handleUndo,
    },
  });
};

const ValidateSignatureTool = ValidateSignature as ToolComponent;
ValidateSignatureTool.tool = () => useValidateSignatureOperation;
ValidateSignatureTool.getDefaultParameters = () => ({ ...defaultParameters });

export default ValidateSignatureTool;
