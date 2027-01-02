import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { Center, Box, LoadingOverlay } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  useFileSelection,
  useFileState,
  useFileManagement,
  useFileActions,
} from "@editor/contexts/FileContext";
import { useNavigationActions } from "@editor/contexts/NavigationContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { zipFileService } from "@editor/services/zipFileService";
import { detectFileExtension } from "@editor/utils/fileUtils";
import FileEditorThumbnail from "@editor/components/fileEditor/FileEditorThumbnail";
import AddFileCard from "@editor/components/fileEditor/AddFileCard";
import FilePickerModal from "@editor/components/shared/FilePickerModal";
import { FileId, StirlingFile } from "@editor/types/fileContext";
import { alert } from "@editor/components/toast";
import { downloadFileWithPolicy as downloadFile } from "@editor/services/exportWithPolicy";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import { usePolicyFileBadges } from "@editor/hooks/usePolicyFileBadges";
import { useSaveStoredFile } from "@editor/hooks/useSaveStoredFile";
import type { FileItemPolicyRef } from "@editor/components/shared/PolicyBadges";
import {
  rowHeightPx,
  useVirtualFileRows,
} from "@editor/components/filesPage/useVirtualFileRows";
import styles from "@editor/components/fileEditor/FileEditor.module.css";

const EMPTY_POLICIES: FileItemPolicyRef[] = [];

function readGridGap(grid: HTMLElement): number {
  const value = getComputedStyle(grid).rowGap;
  const numeric = Number.parseFloat(value);
  if (!Number.isFinite(numeric)) return 0;
  if (value.trim().endsWith("rem")) {
    const rootFontSize =
      Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
      16;
    return numeric * rootFontSize;
  }
  return numeric;
}

interface FileEditorProps {
  onOpenPageEditor?: () => void;
  onMergeFiles?: (files: StirlingFile[]) => void;
  toolMode?: boolean;
  supportedExtensions?: string[];
}

const FileEditor = ({
  toolMode = false,
  supportedExtensions = ["pdf"],
}: FileEditorProps) => {
  const { t } = useTranslation();
  const policyFileBadges = usePolicyFileBadges();

  const isFileSupported = useCallback(
    (fileName: string): boolean => {
      const extension = detectFileExtension(fileName);
      return extension ? supportedExtensions.includes(extension) : false;
    },
    [supportedExtensions],
  );

  const { state, selectors } = useFileState();
  const { addFiles, removeFiles, reorderFiles } = useFileManagement();
  const { actions: fileActions } = useFileActions();
  const saver = useSaveStoredFile();
  const { selectedFileIds, setSelectedFiles } = useFileSelection();

  const activeStirlingFileStubs = useMemo(
    () => selectors.getStirlingFileStubs(),
    [state.files.byId, state.files.ids],
  );

  // Stable callbacks read current stubs and selection without invalidating memoized thumbnails.
  const stubsRef = useRef(activeStirlingFileStubs);
  stubsRef.current = activeStirlingFileStubs;
  const selectedFileIdsRef = useRef(selectedFileIds);
  selectedFileIdsRef.current = selectedFileIds;

  const { actions: navActions } = useNavigationActions();

  const { setActiveFileIndex, setActiveFileId } = useViewer();

  const [_status, _setStatus] = useState<string | null>(null);

  const showStatus = useCallback(
    (
      message: string,
      type: "neutral" | "success" | "warning" | "error" = "neutral",
    ) => {
      alert({
        alertType: type,
        title: message,
        expandable: false,
        durationMs: 4000,
      });
    },
    [],
  );
  const showError = useCallback(
    (message: string) => {
      alert({
        alertType: "error",
        title: t("common.error", "Error"),
        body: message,
        expandable: true,
      });
    },
    [t],
  );

  const { selectedTool } = useToolWorkflow();

  const maxAllowed = useMemo<number>(() => {
    const rawMax = selectedTool?.maxFiles;
    return !toolMode || rawMax == null || rawMax < 0 ? Infinity : rawMax;
  }, [selectedTool?.maxFiles, toolMode]);

  const [showFilePickerModal, setShowFilePickerModal] = useState(false);

  const handleFileUpload = useCallback(
    async (uploadedFiles: File[]) => {
      try {
        await addFiles(uploadedFiles, { selectFiles: true });
        if (Number.isFinite(maxAllowed)) {
          const nowSelectedIds = selectors
            .getSelectedStirlingFileStubs()
            .map((r) => r.id);
          if (nowSelectedIds.length > maxAllowed) {
            setSelectedFiles(nowSelectedIds.slice(-maxAllowed));
          }
        }
        showStatus(
          t("fileEditor.filesAdded", {
            count: uploadedFiles.length,
            defaultValue_one: "Added {{count}} file",
            defaultValue_other: "Added {{count}} files",
          }),
          "success",
        );
      } catch (err) {
        const errorMessage =
          err instanceof Error
            ? err.message
            : t("fileEditor.processFilesFailed", "Failed to process files");
        showError(errorMessage);
        console.error("File processing error:", err);
      }
    },
    [
      addFiles,
      showStatus,
      showError,
      selectors,
      maxAllowed,
      setSelectedFiles,
      t,
    ],
  );

  useEffect(() => {
    if (Number.isFinite(maxAllowed) && selectedFileIds.length > maxAllowed) {
      setSelectedFiles(selectedFileIds.slice(-maxAllowed));
    }
  }, [maxAllowed, selectedFileIds, setSelectedFiles]);

  const handleReorderFiles = useCallback(
    (sourceFileId: FileId, targetFileId: FileId, selectedFileIds: FileId[]) => {
      const currentIds = stubsRef.current.map((r) => r.id);

      const sourceIndex = currentIds.findIndex((id) => id === sourceFileId);
      const targetIndex = currentIds.findIndex((id) => id === targetFileId);

      if (sourceIndex === -1 || targetIndex === -1) {
        console.warn("Could not find source or target file for reordering");
        return;
      }

      const filesToMove =
        selectedFileIds.length > 1
          ? selectedFileIds.filter((id) => currentIds.includes(id))
          : [sourceFileId];

      const newOrder = [...currentIds];

      // Remove files to move from their current positions (in reverse order to maintain indices)
      const sourceIndices = filesToMove
        .map((id) => newOrder.findIndex((nId) => nId === id))
        .sort((a, b) => b - a); // Sort descending

      sourceIndices.forEach((index) => {
        newOrder.splice(index, 1);
      });

      let insertIndex = newOrder.findIndex((id) => id === targetFileId);
      if (insertIndex !== -1) {
        const isMovingForward = sourceIndex < targetIndex;
        if (isMovingForward) {
          insertIndex += 1;
        }
      } else {
        insertIndex = newOrder.length;
      }

      newOrder.splice(insertIndex, 0, ...filesToMove);

      // View transitions can crash WebKitGTK when accelerated compositing is unavailable.
      reorderFiles(newOrder);

      const moveCount = filesToMove.length;
      showStatus(
        t("fileEditor.filesReordered", {
          count: moveCount,
          defaultValue_one: "File reordered",
          defaultValue_other: "{{count}} files reordered",
        }),
      );
    },
    [reorderFiles, showStatus, t],
  );

  const handleCloseFile = useCallback(
    (fileId: FileId) => {
      const record = stubsRef.current.find((r) => r.id === fileId);
      const file = record ? selectors.getFile(record.id) : null;
      if (record && file) {
        removeFiles([record.id], false);
        setSelectedFiles(
          selectedFileIdsRef.current.filter((id) => id !== record.id),
        );
      }
    },
    [selectors, removeFiles, setSelectedFiles],
  );

  const handleDownloadFile = useCallback(
    async (fileId: FileId) => {
      const record = stubsRef.current.find((r) => r.id === fileId);
      const file = record ? selectors.getFile(record.id) : null;
      if (!record || !file) return;
      // Beside a save to another home this is a one-off copy, not a new disk link.
      const linksToDisk = !saver.targetFor(record);
      try {
        const result = await downloadFile({
          data: file,
          filename: record.name,
          localPath: linksToDisk ? record.localFilePath : undefined,
          fileId,
        });
        if (linksToDisk && result.savedPath) {
          fileActions.updateStirlingFileStub(fileId, {
            localFilePath: record.localFilePath ?? result.savedPath,
            isDirty: false,
          });
        }
      } catch (error) {
        alert({
          alertType: "error",
          title: t("fileEditor.saveFailed", "Save failed"),
          body: error instanceof Error ? error.message : String(error),
          privateBody: true,
          expandable: false,
        });
      }
    },
    [selectors, fileActions, saver, t],
  );

  const handleSaveFile = useCallback(
    async (fileId: FileId) => {
      const record = stubsRef.current.find((r) => r.id === fileId);
      if (!record) return false;
      const file = selectors.getFile(fileId) ?? undefined;
      return (await saver.saveStoredFile(record, file)) === "saved";
    },
    [saver, selectors],
  );

  const handleUnzipFile = useCallback(
    async (fileId: FileId) => {
      const record = stubsRef.current.find((r) => r.id === fileId);
      const file = record ? selectors.getFile(record.id) : null;
      if (record && file) {
        try {
          const result = await zipFileService.extractAndStoreFilesWithHistory(
            file,
            record,
          );

          if (result.success && result.extractedStubs.length > 0) {
            await fileActions.addStirlingFileStubs(result.extractedStubs, {
              selectFiles: true,
            });

            removeFiles([fileId], false);

            alert({
              alertType: "success",
              title: t("fileEditor.unzip.extracted", {
                count: result.extractedStubs.length,
                name: file.name,
                defaultValue_one: "Extracted {{count}} file from {{name}}",
                defaultValue_other: "Extracted {{count}} files from {{name}}",
              }),
              privateTitle: true,
              expandable: false,
              durationMs: 3500,
            });
          } else {
            alert({
              alertType: "error",
              title: t(
                "fileEditor.unzip.failed",
                "Failed to extract files from {{name}}",
                { name: file.name },
              ),
              privateTitle: true,
              body: result.errors.join("\n"),
              privateBody: true,
              expandable: true,
              durationMs: 3500,
            });
          }
        } catch (error) {
          console.error("Failed to unzip file:", error);
          alert({
            alertType: "error",
            title: t("fileEditor.unzip.error", "Error unzipping {{name}}", {
              name: file.name,
            }),
            privateTitle: true,
            expandable: false,
            durationMs: 3500,
          });
        }
      }
    },
    [selectors, fileActions, removeFiles, t],
  );

  const handleViewFile = useCallback(
    (fileId: FileId) => {
      const index = stubsRef.current.findIndex((r) => r.id === fileId);
      if (index !== -1) {
        setActiveFileId(fileId);
        setActiveFileIndex(index);
        navActions.setWorkbench("viewer");
      }
    },
    [setActiveFileId, setActiveFileIndex, navActions.setWorkbench],
  );

  const handleLoadFromStorage = useCallback(
    async (selectedFiles: File[]) => {
      if (selectedFiles.length === 0) return;

      try {
        showStatus(
          t("fileEditor.loadedFromStorage", {
            count: selectedFiles.length,
            defaultValue_one: "Loaded {{count}} file from storage",
            defaultValue_other: "Loaded {{count}} files from storage",
          }),
        );
      } catch (err) {
        console.error("Error loading files from storage:", err);
        showError(
          t(
            "fileEditor.loadFromStorageFailed",
            "Failed to load some files from storage",
          ),
        );
      }
    },
    [showStatus, showError, t],
  );

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [rowHeight, setRowHeight] = useState(() => rowHeightPx(true));
  const [addRowHeight, setAddRowHeight] = useState(0);
  const [gridGap, setGridGap] = useState(0);
  const [pinnedFileIds, setPinnedFileIds] = useState<Set<FileId>>(
    () => new Set(),
  );

  const handleInteractionChange = useCallback(
    (fileId: FileId, active: boolean) => {
      setPinnedFileIds((previous) => {
        if (previous.has(fileId) === active) return previous;
        const next = new Set(previous);
        if (active) next.add(fileId);
        else next.delete(fileId);
        return next;
      });
    },
    [],
  );

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => setViewportHeight(el.clientHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const totalItems =
    activeStirlingFileStubs.length > 0 ? activeStirlingFileStubs.length + 1 : 0;

  const virtualOptions = useMemo(
    () => ({
      gap: gridGap,
      ...(addRowHeight > 0 ? { firstRowHeight: addRowHeight } : {}),
    }),
    [gridGap, addRowHeight],
  );
  const {
    range,
    padTop,
    padBottom,
    columns,
    active: isVirtualActive,
    setContainer,
  } = useVirtualFileRows(totalItems, rowHeight, true, virtualOptions);

  const setGridContainer = useCallback(
    (el: HTMLDivElement | null) => {
      gridRef.current = el;
      setContainer(el);
    },
    [setContainer],
  );

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const gap = readGridGap(grid);
    setGridGap((prev) => (prev === gap ? prev : gap));

    const card = grid.querySelector<HTMLElement>(
      '[data-testid="file-thumbnail"]',
    );
    const addCard = grid.querySelector<HTMLElement>(
      '[data-testid="add-file-card-cell"]',
    );
    if (!card && !addCard) return;
    const measure = () => {
      if (card) {
        const height = Math.round(card.getBoundingClientRect().height);
        if (height > 0) {
          setRowHeight((prev) => (prev === height ? prev : height));
        }
      }
      if (addCard) {
        const height = Math.round(addCard.getBoundingClientRect().height);
        if (height > 0) {
          setAddRowHeight((prev) => (prev === height ? prev : height));
        }
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (card) observer.observe(card);
    if (addCard) observer.observe(addCard);
    return () => observer.disconnect();
  }, [range.start, range.end, totalItems, isVirtualActive, columns]);

  const fallbackViewportHeight =
    viewportHeight ||
    (typeof window !== "undefined" ? window.innerHeight : 0) ||
    rowHeight;
  const initialItemCap =
    Math.max(1, Math.ceil(fallbackViewportHeight / rowHeight)) *
    Math.max(1, columns);
  const effectiveEnd = isVirtualActive
    ? range.end
    : Math.min(range.end, initialItemCap);
  const startFileIndex = Math.max(0, range.start - 1);
  const endFileIndex = Math.max(0, effectiveEnd - 1);
  const visibleRecords = activeStirlingFileStubs.slice(
    startFileIndex,
    endFileIndex,
  );
  const visibleFileIds = new Set(visibleRecords.map((record) => record.id));
  const renderedFiles = [
    ...visibleRecords.map((record, sliceIndex) => ({
      record,
      index: startFileIndex + sliceIndex,
      hidden: false,
    })),
    ...(pinnedFileIds.size > 0
      ? activeStirlingFileStubs
          .filter(
            (record) =>
              pinnedFileIds.has(record.id) && !visibleFileIds.has(record.id),
          )
          .map((record) => ({
            record,
            index: activeStirlingFileStubs.indexOf(record),
            hidden: true,
          }))
      : []),
  ];

  return (
    <Box
      ref={scrollContainerRef}
      className="file-editor-content"
      tabIndex={-1}
      pos="relative"
      style={{ overflow: "auto", height: "100%", width: "100%" }}
    >
      <LoadingOverlay visible={state.ui.isProcessing} />

      <Box p="md">
        {activeStirlingFileStubs.length === 0 ? (
          <Center h="60vh">
            <AddFileCard
              onFilesSelected={(files) => void handleFileUpload(files)}
            />
          </Center>
        ) : (
          <div
            ref={setGridContainer}
            data-file-count={activeStirlingFileStubs.length}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(276px, 1fr))",
              alignItems: "start",
              rowGap: "1.5rem",
              padding: "1rem",
              pointerEvents: "auto",
            }}
          >
            {padTop > gridGap && (
              <div
                aria-hidden="true"
                className={styles.virtualPad}
                style={{ height: padTop - gridGap }}
              />
            )}

            {range.start === 0 && (
              <AddFileCard
                key="add-file-card"
                onFilesSelected={(files) => void handleFileUpload(files)}
              />
            )}

            {renderedFiles.map(({ record, index, hidden }) => (
              <FileEditorThumbnail
                key={record.id}
                file={record}
                index={index}
                totalFiles={activeStirlingFileStubs.length}
                onCloseFile={handleCloseFile}
                onViewFile={handleViewFile}
                onReorderFiles={handleReorderFiles}
                onDownloadFile={handleDownloadFile}
                onSaveFile={handleSaveFile}
                unsaved={saver.isUnsaved(record)}
                saveTarget={saver.targetFor(record)}
                onUnzipFile={handleUnzipFile}
                toolMode={toolMode}
                isSupported={isFileSupported(record.name)}
                policies={policyFileBadges.get(record.id) ?? EMPTY_POLICIES}
                hidden={hidden}
                onInteractionChange={handleInteractionChange}
              />
            ))}

            {padBottom > gridGap && (
              <div
                aria-hidden="true"
                className={styles.virtualPad}
                style={{ height: padBottom - gridGap }}
              />
            )}
          </div>
        )}
      </Box>

      <FilePickerModal
        opened={showFilePickerModal}
        onClose={() => setShowFilePickerModal(false)}
        storedFiles={[]} // FileEditor doesn't have access to stored files, needs to be passed from parent
        onSelectFiles={handleLoadFromStorage}
      />
    </Box>
  );
};

export default FileEditor;
