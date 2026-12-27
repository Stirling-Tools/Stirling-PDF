import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useContext,
} from "react";
import { useTranslation } from "react-i18next";
import {
  listAttachments,
  applyBatchAttachmentOps,
  extractAttachments as apiExtractAttachments,
  extractSingleAttachment as apiExtractSingleAttachment,
  parseBlobError,
} from "@editor/services/attachmentService";
import { downloadFileWithPolicy } from "@editor/services/exportWithPolicy";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import {
  preflightPdfOperation,
  prepareUnlockedFile,
  protectUnlockedResults,
} from "@editor/services/pdfSessionUnlock";
import { FileActionsContext } from "@editor/contexts/file/contexts";
import { usePurviewRevision } from "@editor/hooks/useRightsManagedPdf";
import { purview, purviewEnabled } from "@editor/services/purview";
import { isStirlingFile } from "@editor/types/fileContext";

const LIST_ENDPOINT = "/api/v1/misc/list-attachments";
const EXTRACT_ALL_ENDPOINT = "/api/v1/misc/extract-attachments";
const EXTRACT_ONE_ENDPOINT = "/api/v1/misc/extract-single-attachment";
const SAVE_ENDPOINT = "/api/v1/misc/batch-process-attachments";

export type DraftRowKind = "existing" | "staged" | "renamed" | "deleted";

export interface DraftAttachmentRow {
  id: string;
  originalName: string;
  name: string;
  size?: number;
  contentType?: string;
  kind: DraftRowKind;
  file?: File;
  /** Fetch generation this row was staged in, so a late list response can keep it. */
  stagedGen?: number;
}

interface UseAttachmentManagerOptions {
  activeFile: File | null;
  onFileUpdated?: (updatedFile: File) => void;
  onError?: (errorMessage: string) => void;
}

function createUpdatedFile(blob: Blob, originalFile: File): File {
  return new File([blob], originalFile.name, {
    type: originalFile.type || "application/pdf",
    lastModified: Date.now(),
  });
}

// A staged row's File carries its original name; rename before upload so the
// embedded attachment keeps the name the user chose.
function rebuildStagedFile(
  file: File | undefined,
  newName: string,
): File | undefined {
  if (!file) return file;
  return new File([file], newName, {
    type: file.type,
    lastModified: file.lastModified,
  });
}

export function useAttachmentManager({
  activeFile,
  onFileUpdated,
  onError,
}: UseAttachmentManagerOptions) {
  const { t } = useTranslation();
  const fileActions = useContext(FileActionsContext)?.actions;
  const [rows, setRows] = useState<DraftAttachmentRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [activeAction, setActiveAction] = useState<string | null>(null);

  // Generation counter to prevent race conditions on fast file switches
  const genRef = useRef<number>(0);
  const skipNextFetchRef = useRef<boolean>(false);
  const activeFileRef = useRef<File | null>(activeFile);
  activeFileRef.current = activeFile;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const prevActiveFileKeyRef = useRef<string | null>(null);

  // Stable string identifier for activeFile
  const activeFileKey = activeFile
    ? `${activeFile.name}-${activeFile.size}-${activeFile.lastModified}`
    : "";

  const fetchAttachmentsForFile = useCallback(async (file: File | null) => {
    if (!file) {
      setRows([]);
      return;
    }
    const currentGen = ++genRef.current;
    setIsLoading(true);
    try {
      const list = await listAttachments(
        purviewEnabled()
          ? await prepareUnlockedFile(file, LIST_ENDPOINT)
          : file,
      );
      if (currentGen !== genRef.current) return;
      const initialRows: DraftAttachmentRow[] = list.map((att, idx) => ({
        id: `existing-${att.filename}-${idx}`,
        originalName: att.filename,
        name: att.filename,
        size: att.size,
        contentType: att.contentType,
        kind: "existing",
      }));
      // A user can pick files while the list request is in flight; keep the
      // rows staged for this generation instead of dropping them on the floor.
      setRows((prev) => [
        ...initialRows,
        ...prev.filter(
          (row) => row.kind === "staged" && row.stagedGen === currentGen,
        ),
      ]);
    } catch (err) {
      if (currentGen !== genRef.current) return;
      setRows([]);
      const msg = await parseBlobError(err, "Failed to load attachments.");
      onErrorRef.current?.(msg);
    } finally {
      if (currentGen === genRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      prevActiveFileKeyRef.current = activeFileKey;
      return;
    }

    if (prevActiveFileKeyRef.current !== activeFileKey) {
      prevActiveFileKeyRef.current = activeFileKey;
      fetchAttachmentsForFile(activeFileRef.current);
    }
  }, [activeFileKey, fetchAttachmentsForFile]);

  const stageFiles = useCallback(
    (newFiles: File[]) => {
      setRows((prev) => {
        const existingNames = new Set(
          prev
            .filter((r) => r.kind !== "deleted")
            .map((r) => r.name.toLowerCase()),
        );

        const validNewRows: DraftAttachmentRow[] = [];
        for (let idx = 0; idx < newFiles.length; idx++) {
          const file = newFiles[idx];
          if (existingNames.has(file.name.toLowerCase())) {
            onError?.(
              t(
                "attachments.duplicateName",
                "Attachment with name '{{name}}' already exists.",
                {
                  name: file.name,
                },
              ),
            );
            continue;
          }
          existingNames.add(file.name.toLowerCase());
          validNewRows.push({
            id: `staged-${file.name}-${file.size}-${Date.now()}-${idx}`,
            originalName: file.name,
            name: file.name,
            size: file.size,
            contentType: file.type || "application/octet-stream",
            kind: "staged",
            file,
            stagedGen: genRef.current,
          });
        }
        return [...prev, ...validNewRows];
      });
    },
    [onError, t],
  );

  const toggleDeleteRow = useCallback((id: string) => {
    setRows((prev) =>
      prev
        .filter((row) => !(row.id === id && row.kind === "staged"))
        .map((row) => {
          if (row.id !== id) return row;
          if (row.kind === "deleted") {
            const restoredKind =
              row.name !== row.originalName ? "renamed" : "existing";
            return { ...row, kind: restoredKind };
          }
          return { ...row, kind: "deleted" };
        }),
    );
  }, []);

  const restoreRow = useCallback((id: string) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const restoredKind =
          row.name !== row.originalName ? "renamed" : "existing";
        return { ...row, kind: restoredKind };
      }),
    );
  }, []);

  const renameRow = useCallback(
    (id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;

      setRows((prev) => {
        const isDuplicate = prev.some(
          (r) =>
            r.id !== id &&
            r.kind !== "deleted" &&
            r.name.toLowerCase() === trimmed.toLowerCase(),
        );
        if (isDuplicate) {
          onError?.(
            t(
              "attachments.duplicateName",
              "An attachment named '{{name}}' already exists.",
              {
                name: trimmed,
              },
            ),
          );
          return prev;
        }

        return prev.map((row) => {
          if (row.id !== id) return row;
          if (row.kind === "staged") {
            return {
              ...row,
              name: trimmed,
              file: rebuildStagedFile(row.file, trimmed),
            };
          }
          const newKind = trimmed === row.originalName ? "existing" : "renamed";
          return { ...row, name: trimmed, kind: newKind };
        });
      });
    },
    [onError, t],
  );

  const unlockedFor = useCallback(
    async (file: File, endpoint: string): Promise<File | null> => {
      if (!purviewEnabled()) return file;
      if (
        isStirlingFile(file) &&
        !(await preflightPdfOperation([file], endpoint, false, (target) =>
          fileActions
            ? fileActions.requestPdfOwnerAccess(
                target.fileId,
                t("home.addAttachments.title", "Manage Attachments"),
              )
            : Promise.resolve(false),
        ))
      )
        return null;
      return prepareUnlockedFile(file, endpoint);
    },
    [fileActions, t],
  );

  const extractAllZip = useCallback(async () => {
    if (!activeFile) return;
    setActiveAction("extractAll");
    try {
      const readable = await unlockedFor(activeFile, EXTRACT_ALL_ENDPOINT);
      if (!readable) return;
      const zipBlob = await apiExtractAttachments(readable);
      const baseName = activeFile.name.replace(/\.[^/.]+$/, "");
      const zipFilename = `${baseName}_attachments.zip`;
      await downloadFileWithPolicy({ data: zipBlob, filename: zipFilename });
    } catch (err) {
      const msg = await parseBlobError(err, "Failed to extract attachments.");
      onError?.(msg);
    } finally {
      setActiveAction(null);
    }
  }, [activeFile, onError, unlockedFor]);

  const extractSingle = useCallback(
    async (filename: string) => {
      if (!activeFile || !filename) return;
      setActiveAction(`extract-${filename}`);
      try {
        const readable = await unlockedFor(activeFile, EXTRACT_ONE_ENDPOINT);
        if (!readable) return;
        const fileBlob = await apiExtractSingleAttachment(readable, filename);
        await downloadFileWithPolicy({ data: fileBlob, filename });
      } catch (err) {
        const msg = await parseBlobError(err, "Failed to download attachment.");
        onError?.(msg);
      } finally {
        setActiveAction(null);
      }
    },
    [activeFile, onError, unlockedFor],
  );

  const rightsRevision = usePurviewRevision();
  const extractBlockedReason = useMemo(() => {
    const module = purview();
    const opened = module?.getOpenedRightsManagedPdf(activeFile);
    return module && opened
      ? module.rightsManagedRunBlockReason(opened, EXTRACT_ALL_ENDPOINT)
      : undefined;
  }, [activeFile, rightsRevision]);

  const pendingChangesCount = useMemo(() => {
    return rows.filter((r) => r.kind !== "existing").length;
  }, [rows]);

  const hasChanges = pendingChangesCount > 0;

  const saveDraft = useCallback(
    async (convertToPdfA3b?: boolean): Promise<boolean> => {
      if (!activeFile) return false;
      const saveGen = ++genRef.current;
      setIsSaving(true);
      setActiveAction("save");

      try {
        if (
          purviewEnabled() &&
          convertToPdfA3b &&
          getPdfAccess(activeFile)?.encrypted
        )
          throw new Error(
            t(
              "attachments.pdfaNeedsPasswordRemoved",
              "PDF/A-3b files can't be password-protected. Remove the password first, then convert.",
            ),
          );
        const editable = await unlockedFor(activeFile, SAVE_ENDPOINT);
        if (!editable) return false;
        const renames = rows
          .filter((r) => r.kind === "renamed")
          .map((r) => ({ oldName: r.originalName, newName: r.name }));

        const deletions = rows
          .filter((r) => r.kind === "deleted")
          .map((r) => r.originalName);

        const additions = rows
          .filter((r) => r.kind === "staged" && r.file)
          .map((r) => r.file as File);

        const updatedBlob = await applyBatchAttachmentOps(editable, {
          renames,
          deletions,
          additions,
          convertToPdfA3b,
        });

        if (saveGen !== genRef.current) return false;

        const unlockedResult = createUpdatedFile(updatedBlob, activeFile);
        const [updatedFile] = purviewEnabled()
          ? await protectUnlockedResults(
              [unlockedResult],
              [activeFile],
              SAVE_ENDPOINT,
            )
          : [unlockedResult];
        if (saveGen !== genRef.current) return false;

        const newList = await listAttachments(unlockedResult);
        if (saveGen !== genRef.current) return false;

        const freshRows: DraftAttachmentRow[] = newList.map((att, idx) => ({
          id: `existing-${att.filename}-${idx}`,
          originalName: att.filename,
          name: att.filename,
          size: att.size,
          contentType: att.contentType,
          kind: "existing",
        }));
        setRows(freshRows);

        if (onFileUpdated) {
          skipNextFetchRef.current = true;
          onFileUpdated(updatedFile);
        }
        return true;
      } catch (err) {
        if (saveGen !== genRef.current) return false;
        skipNextFetchRef.current = false;
        const msg = await parseBlobError(
          err,
          "Failed to save attachment changes.",
        );
        onError?.(msg);
        return false;
      } finally {
        if (saveGen === genRef.current) {
          setIsSaving(false);
          setActiveAction(null);
        }
      }
    },
    [activeFile, rows, onFileUpdated, onError, t, unlockedFor],
  );

  const discardDraft = useCallback(() => {
    fetchAttachmentsForFile(activeFileRef.current);
  }, [fetchAttachmentsForFile]);

  return {
    rows,
    hasChanges,
    pendingChangesCount,
    isLoading,
    isSaving,
    activeAction,
    stageFiles,
    toggleDeleteRow,
    restoreRow,
    renameRow,
    extractAllZip,
    extractSingle,
    extractBlockedReason,
    saveDraft,
    discardDraft,
  };
}
