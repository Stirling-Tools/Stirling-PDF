import { useCallback, useState } from "react";
import { AddAttachmentsParameters } from "@editor/hooks/tools/addAttachments/useAddAttachmentsParameters";
import { useAttachmentManager } from "@editor/hooks/tools/addAttachments/useAttachmentManager";
import { AttachmentManagerUI } from "@editor/components/tools/addAttachments/AttachmentManagerUI";
import ErrorNotification from "@editor/components/tools/shared/ErrorNotification";
import { purviewEnabled } from "@editor/services/purview";

interface AddAttachmentsSettingsProps {
  parameters: AddAttachmentsParameters;
  onParameterChange: <K extends keyof AddAttachmentsParameters>(
    key: K,
    value: AddAttachmentsParameters[K],
  ) => void;
  disabled?: boolean;
  activeFile?: File | null;
  onFileUpdated?: (file: File) => void;
  onError?: (errorMessage: string) => void;
}

const AddAttachmentsSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  activeFile = null,
  onFileUpdated,
  onError,
}: AddAttachmentsSettingsProps) => {
  const handleFileUpdated = useCallback(
    (updatedFile: File) => {
      onFileUpdated?.(updatedFile);
    },
    [onFileUpdated],
  );

  const [error, setError] = useState<string | null>(null);
  const handleError = useCallback(
    (message: string) => {
      if (purviewEnabled()) setError(message);
      onError?.(message);
    },
    [onError],
  );

  const manager = useAttachmentManager({
    activeFile,
    onFileUpdated: handleFileUpdated,
    onError: handleError,
  });

  const handleStageFiles = (files: File[]) => {
    manager.stageFiles(files);
    const updatedStaged = [...(parameters?.attachments || []), ...files];
    onParameterChange("attachments", updatedStaged);
  };

  const handleSaveDraft = async () => {
    setError(null);
    const success = await manager.saveDraft(parameters.convertToPdfA3b);
    if (success) {
      onParameterChange("attachments", []);
    }
  };

  return (
    <>
      {error && (
        <ErrorNotification error={error} onClose={() => setError(null)} />
      )}
      <AttachmentManagerUI
        rows={manager.rows}
        hasChanges={manager.hasChanges}
        pendingChangesCount={manager.pendingChangesCount}
        isLoading={manager.isLoading}
        isSaving={manager.isSaving}
        activeAction={manager.activeAction}
        convertToPdfA3b={parameters?.convertToPdfA3b || false}
        disabled={disabled}
        onStageFiles={handleStageFiles}
        onToggleDeleteRow={manager.toggleDeleteRow}
        onRestoreRow={manager.restoreRow}
        onRenameRow={manager.renameRow}
        onExtractSingle={manager.extractSingle}
        onExtractAllZip={manager.extractAllZip}
        extractBlockedReason={manager.extractBlockedReason}
        onSaveDraft={handleSaveDraft}
        onDiscardDraft={manager.discardDraft}
        onConvertToPdfA3bChange={(val) =>
          onParameterChange("convertToPdfA3b", val)
        }
      />
    </>
  );
};

export default AddAttachmentsSettings;
