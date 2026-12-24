import React from "react";
import FileStatusIndicator, {
  needsMoreFiles,
} from "@editor/components/tools/shared/FileStatusIndicator";
import { AddFilesMenu } from "@editor/components/shared/AddFilesMenu";
import type { StirlingFile, StirlingFileStub } from "@editor/types/fileContext";
import i18n from "@editor/i18n";
import { useViewScopedFileStubs } from "@editor/hooks/tools/shared/useViewScopedFiles";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import { purview } from "@editor/services/purview";
import { usePurviewRevision } from "@editor/hooks/useRightsManagedPdf";
import {
  getPdfAccess,
  signedPdfEditsBlocked,
} from "@editor/services/pdfAccessService";

export interface FilesToolStepProps {
  selectedFiles: StirlingFile[];
  isCollapsed?: boolean;
  onCollapsedClick?: () => void;
  minFiles?: number;
  showUnavailableFiles?: boolean;
}

function unavailablePasswordOrSigned(file: StirlingFileStub): boolean {
  const access = getPdfAccess(file.id);
  return Boolean(
    (file.processedFile?.isEncrypted && access) ||
    signedPdfEditsBlocked(access),
  );
}

/** Adds the reasons a Purview file is left out; mounted only once Purview has loaded. */
function PurviewFilesStepContent({
  selectedFiles,
  minFiles,
  showUnavailableFiles = true,
}: FilesToolStepProps) {
  usePdfAccess(undefined);
  const files = useViewScopedFileStubs();
  const { selectedTool } = useToolWorkflow();
  const endpoint = selectedTool?.operationConfig?.endpoint;
  const reasons = new Map<string, string>();
  const unavailableFiles = showUnavailableFiles
    ? files.filter((file) => {
        if (selectedFiles.some((selected) => selected.fileId === file.id))
          return false;
        const reason =
          typeof endpoint === "string"
            ? purview()?.rightsManagedToolBlockReason(endpoint, file.id)
            : undefined;
        if (reason) {
          reasons.set(file.id, reason);
          return true;
        }
        const access = getPdfAccess(file.id);
        return access?.rightsManaged
          ? signedPdfEditsBlocked(access)
          : unavailablePasswordOrSigned(file);
      })
    : [];
  return (
    <FileStatusIndicator
      selectedFiles={selectedFiles}
      minFiles={minFiles}
      unavailableFiles={unavailableFiles}
      purviewReasons={reasons}
    />
  );
}

function FilesStepContent(props: FilesToolStepProps) {
  usePurviewRevision();
  return purview() ? (
    <PurviewFilesStepContent {...props} />
  ) : (
    <StandardFilesStepContent {...props} />
  );
}

function StandardFilesStepContent({
  selectedFiles,
  minFiles,
  showUnavailableFiles = true,
}: FilesToolStepProps) {
  usePdfAccess(undefined);
  const files = useViewScopedFileStubs();
  const unavailableFiles = showUnavailableFiles
    ? files.filter(
        (file) =>
          unavailablePasswordOrSigned(file) &&
          !selectedFiles.some((selected) => selected.fileId === file.id),
      )
    : [];
  return (
    <FileStatusIndicator
      selectedFiles={selectedFiles}
      minFiles={minFiles}
      unavailableFiles={unavailableFiles}
    />
  );
}

interface StepBaseProps {
  isVisible?: boolean;
  isCollapsed?: boolean;
  onCollapsedClick?: () => void;
  headerAction?: React.ReactNode;
}

export function createFilesToolStep<T>(
  createStep: (
    title: string,
    props: StepBaseProps,
    children?: React.ReactNode,
  ) => T,
  props: FilesToolStepProps,
): T {
  return createStep(
    i18n.t("files.title", "Files"),
    {
      isVisible: true,
      isCollapsed: props.isCollapsed,
      onCollapsedClick: props.onCollapsedClick,
      // Until the tool has enough files the step shows the sources inline.
      headerAction: needsMoreFiles(
        props.selectedFiles.length,
        props.minFiles,
      ) ? undefined : (
        <AddFilesMenu />
      ),
    },
    <FilesStepContent {...props} />,
  );
}
