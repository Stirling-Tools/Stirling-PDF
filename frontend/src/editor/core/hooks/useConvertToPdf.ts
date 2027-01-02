import { useCallback } from "react";
import { useFileActions } from "@editor/contexts/FileContext";
import {
  useToolWorkflowActions,
  useToolWorkflowData,
} from "@editor/contexts/ToolWorkflowContext";
import { CONVERSION_MATRIX } from "@editor/constants/convertConstants";
import type { FileId } from "@editor/types/file";
import { detectFileExtension } from "@editor/utils/fileUtils";

/**
 * Whether the Convert tool can take this file, and an action that opens it with
 * the file selected: tools work on the selection, which need not be this file.
 */
export function useConvertToPdf(
  file: { name: string } | null | undefined,
  fileId: FileId | null | undefined,
): { available: boolean; open: () => void } {
  const { toolAvailability } = useToolWorkflowData();
  const { handleToolSelect } = useToolWorkflowActions();
  const { actions } = useFileActions();

  const extension = file ? detectFileExtension(file.name) : "";
  // The matrix's "any"/"image" wildcard keys would match every file.
  const available =
    toolAvailability["convert"]?.available === true &&
    extension !== "" &&
    extension in CONVERSION_MATRIX;

  const open = useCallback(() => {
    if (fileId) actions.setSelectedFiles([fileId]);
    handleToolSelect("convert");
  }, [fileId, actions, handleToolSelect]);

  return { available, open };
}
