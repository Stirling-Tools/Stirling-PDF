import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { createToolFlow } from "@editor/components/tools/shared/createToolFlow";
import { BaseToolProps, ToolComponent } from "@editor/types/tool";
import { useBaseTool } from "@editor/hooks/tools/shared/useBaseTool";
import { useClassifyRustParameters } from "@editor/hooks/tools/classifyRust/useClassifyRustParameters";
import { useClassifyRustOperation } from "@editor/hooks/tools/classifyRust/useClassifyRustOperation";
import ClassifyRustResultsPanel from "@editor/components/tools/classifyRust/ClassifyRustResultsPanel";
import ClassifyRustTimingPanel from "@editor/components/tools/classifyRust/ClassifyRustTimingPanel";
import {
  onComparison,
  type ClassifyComparison,
} from "@editor/services/classifyComparison";

/**
 * Compares the rule-based Rust classifier, in the browser and on the server,
 * with the current TypeScript heuristic: each file's verdicts side by side and
 * each classifier's time. Leaves the files unchanged; a pipeline runs the
 * server step, which labels them.
 */
const ClassifyRust = (props: BaseToolProps) => {
  const { t } = useTranslation();

  const base = useBaseTool(
    "classifyRust",
    useClassifyRustParameters,
    useClassifyRustOperation,
    props,
  );

  const [comparison, setComparison] = useState<ClassifyComparison | null>(null);
  useEffect(() => onComparison(setComparison), []);

  const selection = base.selectedFiles.map((file) => file.fileId).join(",");
  useEffect(() => setComparison(null), [selection]);

  return createToolFlow({
    files: {
      selectedFiles: base.selectedFiles,
      isCollapsed: false,
    },
    steps: [
      {
        title: t("classifyRust.results.title", "Classification"),
        isVisible: comparison !== null,
        isCollapsed: false,
        content: comparison ? (
          <ClassifyRustResultsPanel files={comparison.files} />
        ) : null,
      },
      {
        title: t("toolTiming.title", "Timing"),
        isVisible: comparison !== null,
        isCollapsed: false,
        content: comparison ? (
          <ClassifyRustTimingPanel
            timings={comparison.timings}
            files={comparison.files.length}
          />
        ) : null,
      },
    ],
    executeButton: {
      text: t("classifyRust.submit", "Classify"),
      loadingText: t("loading"),
      onClick: base.handleExecute,
      paramsValid: true,
    },
    review: {
      isVisible: false,
      operation: base.operation,
      title: t("classifyRust.results.title", "Classification"),
    },
  });
};

export default ClassifyRust as ToolComponent;
