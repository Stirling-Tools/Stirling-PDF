import React, { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox, Loader, Menu, Tooltip } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { PolicyBadges as PolicyBadgeRow } from "@editor/components/shared/PolicyBadges";
import type { FileItemPolicyRef } from "@editor/components/shared/PolicyBadges";
import { FileId } from "@editor/types/file";
import {
  FolderId,
  FolderRecord,
  ROOT_FOLDER_ID,
  folderKind,
} from "@editor/types/folder";
import type { DiskFileEntry } from "@editor/services/localFolderContents";
import { usePolicyFileBadges } from "@editor/hooks/usePolicyFileBadges";
import { useServerProcessingBlock } from "@editor/hooks/useServerProcessingBlock";
import { useProcessingFolders } from "@editor/hooks/useProcessingFolders";
import {
  useVirtualFileRows,
  rowHeightPx,
} from "@editor/components/filesPage/useVirtualFileRows";
import { StirlingFileStub } from "@editor/types/fileContext";
import {
  detectFileExtension,
  formatFileSize,
  getFileDate,
} from "@editor/utils/fileUtils";
import {
  FILES_PAGE_DRAG_TYPE,
  parseFilesPageDragPayload,
  serialiseFilesPageDragPayload,
} from "@editor/components/filesPage/dragDrop";
import { useDropTarget } from "@editor/components/filesPage/useDropTarget";
import {
  getFileOrigin,
  isBrowserOnlyFile,
} from "@editor/components/filesPage/fileOrigin";
import { libraryFileDate } from "@editor/components/filesPage/libraryFileDate";
import { FileOriginBadge } from "@editor/components/filesPage/FileOriginBadge";
import { FolderProcessingTag } from "@editor/components/filesPage/FolderProcessingTag";
import { FolderOriginBadge } from "@editor/components/filesPage/FolderOriginBadge";
import { DiskLinkBadge } from "@editor/components/filesPage/DiskLinkBadge";
import { FolderThumbnail } from "@editor/components/filesPage/FolderThumbnail";
import { useProcessingFolderCounts } from "@editor/components/filesPage/processingFolderCounts";
import { findFolderIcon } from "@editor/components/filesPage/folderIcons";
import { FolderMenu } from "@editor/components/filesPage/FolderMenu";
import {
  useLazyThumbnail,
  useDiskThumbnail,
} from "@editor/hooks/useLazyThumbnail";
import { useFileActionIcons } from "@editor/hooks/useFileActionIcons";
import { useFileActionTerminology } from "@editor/hooks/useFileActionTerminology";
import type { FilesPageSortMode } from "@editor/contexts/FilesPageContext";
import { OpenInNewWindowMenuItem } from "@editor/components/filesPage/OpenInNewWindowMenuItem";
import { RevealInFileManagerMenuItem } from "@editor/components/shared/RevealInFileManagerMenuItem";
import { useLongPress } from "@editor/components/filesPage/useLongPress";
import { useIsTouch } from "@editor/hooks/useIsMobile";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

export type FilesPageViewMode = "grid" | "list";

function formatCompactDate(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** A file's place in its working folder's pipeline, when one is attached. */
export type DiskFileState = "done" | "processing" | "failed" | "waiting";

export interface FilesPageEntry {
  kind: "folder" | "file" | "diskFile";
  folder?: FolderRecord;

  folderFileCount?: number;
  file?: StirlingFileStub;

  disk?: DiskFileEntry;
  /** The file's processing state; absent on a folder with no pipeline. */
  diskState?: DiskFileState;
  /** Whether opening this file must wait for its processing-folder run. */
  processingLocked?: boolean;
  hasOriginal?: boolean;
  /** Parent breadcrumb path for search results outside the current folder. */
  parentPath?: string;
}

/** Picker mode hides library mutations; opening a file confirms its selection. */
export interface FileGridPicker {
  foldersOnly?: boolean;
  /** Format and processing eligibility only; capacity and busy state must not change the selection count. */
  isEligible: (entry: FilesPageEntry) => boolean;
  selectionDisabled: boolean;
  disabledReason: (entry: FilesPageEntry) => string | undefined;
  selectedDiskPaths: ReadonlySet<string>;
  onSelectDiskFile: (entry: DiskFileEntry, shift: boolean) => void;
  onSetDiskSelection: (entries: DiskFileEntry[]) => void;
  onUnzipFile: (file: StirlingFileStub) => void;
}

interface FileGridProps {
  picker?: FileGridPicker;
  entries: FilesPageEntry[];
  selectedFileIds: Set<FileId>;

  activeWorkspaceFileIds?: Set<string>;
  viewMode: FilesPageViewMode;
  onSelectFile: (id: FileId, shiftKey: boolean, ctrlKey: boolean) => void;

  onSetSelection?: (ids: Set<FileId>) => void;
  onOpenFolder: (id: FolderId) => void;
  onOpenFile: (file: StirlingFileStub) => void;
  onOpenDiskFile?: (entry: DiskFileEntry) => void;

  onStartProcessing?: (folder: FolderRecord) => void;
  /** Retry one failed file, by its name in the open folder. */
  onRetryFile?: (name: string) => void;
  /** Restore one file's archived original, by its name in the open folder. */
  onRevertFile?: (name: string) => void;
  /** Ask to restore every original in a folder; the confirm dialog lives upstream. */
  onRequestRevertAll?: (folder: FolderRecord) => void;
  onMoveFiles?: (
    fileIds: FileId[],
    targetFolderId: FolderId | null,
  ) => void | Promise<void>;
  onMoveFolder?: (
    folderId: FolderId,
    newParentId: FolderId | null,
  ) => void | Promise<void>;
  onRenameFolder?: (folder: FolderRecord) => void;
  onDeleteFolder?: (folder: FolderRecord) => void;
  onChangeFolderAppearance?: (
    folderId: FolderId,
    appearance: { color?: string; icon?: string | null },
  ) => void;
  onRemoveFiles?: (fileIds: FileId[]) => void;
  onPromptMoveFiles?: (fileIds: FileId[]) => void;
  /** With a server ID, confirm replacement of the owned file. Otherwise add a new copy. */
  onSaveToServer?: (file: StirlingFileStub) => void;
  /** Open the version-history modal for a file (only when it has >1 version). */
  onVersionHistory?: (file: StirlingFileStub) => void;

  onDownloadFile?: (file: StirlingFileStub) => void;

  onRenameFile?: (file: StirlingFileStub) => void;

  onDuplicateFile?: (file: StirlingFileStub) => void;
  /** When set, the library upload item renders disabled with this tooltip. */
  saveToServerDisabledReason?: string | null;
  /** When supplied the list-view column headers become sortable. */
  sortMode?: FilesPageSortMode;
  onChangeSortMode?: (mode: FilesPageSortMode) => void;

  currentTab?: "all" | "cloud" | "recent" | "shared" | "sharedByMe";
  /** A filter is applied; an empty result then means "no matches", not "no files". */
  searchActive?: boolean;
  /** Cloud reachability; switches the cloud empty-state copy. */
  serverReachable?: boolean;
  /** Empty-state CTA handlers; if absent the matching button hides. */
  onEmptyUpload?: () => void;
  /** Reuse the host's folder control so header and empty-state destinations agree. */
  emptyNewFolderControl?: React.ReactNode;
  /** Report failures through the host; per-row context subscriptions defeat memoization. */
  onActionError?: (message: string) => void;
}

/**
 * Stable callbacks read current props through refs so selection changes do not rerender every row.
 * Keep selection-aware actions here: passing the selection Set to each row defeats React.memo.
 */
interface FileGridActions {
  selectFile: (id: FileId, shiftKey: boolean, ctrlKey: boolean) => void;
  activateFile: (
    file: StirlingFileStub,
    canOpen: boolean,
    shiftKey: boolean,
    ctrlKey: boolean,
  ) => void;
  toggleFile: (id: FileId) => void;
  openFolder: (id: FolderId) => void;
  openFile: (file: StirlingFileStub) => void;
  openDiskFile: (entry: DiskFileEntry) => void;
  startProcessing: (folder: FolderRecord) => void;
  retryFile: (name: string) => void;
  revertFile: (name: string) => void;
  requestRevertAll: (folder: FolderRecord) => void;

  reportError: (err: unknown, label: string) => void;
  renameFolder: (folder: FolderRecord) => void;
  deleteFolder: (folder: FolderRecord) => void;
  changeFolderAppearance: (
    folderId: FolderId,
    appearance: { color?: string; icon?: string | null },
  ) => void;

  dropFilesOnFolder: (fileIds: FileId[], target: FolderId) => void;
  dropFolderOnFolder: (folderId: FolderId, target: FolderId) => void;
  removeFile: (id: FileId) => void;
  /** Move this file — or the whole selection when it is part of one. */
  requestMoveFile: (id: FileId) => void;
  /** Drag payload for this file — or the whole selection when selected. */
  fileDragPayload: (id: FileId) => string;
  saveToServer: (file: StirlingFileStub) => void;
  versionHistory: (file: StirlingFileStub) => void;
  downloadFile: (file: StirlingFileStub) => void;
  renameFile: (file: StirlingFileStub) => void;
  duplicateFile: (file: StirlingFileStub) => void;
  selectDiskFile: (entry: DiskFileEntry, shift: boolean) => void;
  unzipFile: (file: StirlingFileStub) => void;
}

export function FileGrid(props: FileGridProps & { loading?: boolean }) {
  const {
    viewMode,
    entries,
    loading,
    currentTab,
    searchActive,
    serverReachable,
    onEmptyUpload,
    emptyNewFolderControl,
  } = props;

  const latest = useRef(props);
  latest.current = props;
  const touchSelection = useIsTouch() && !props.picker;
  const touchSelectionRef = useRef(touchSelection);
  touchSelectionRef.current = touchSelection;
  const { t } = useTranslation();
  const translateRef = useRef(t);
  translateRef.current = t;
  // One badge subscription avoids rebuilding the full map per row.
  const policyBadges = usePolicyFileBadges();
  const processingBlock = useServerProcessingBlock();
  const actions = useMemo<FileGridActions>(() => {
    const reportDrop = (err: unknown, label: string) => {
      console.error(`[FileGrid] ${label}`, err);
      const translate = translateRef.current;
      latest.current.onActionError?.(
        err instanceof Error
          ? translate("filesPage.error.actionFailedDetail", {
              action: label,
              message: err.message,
              defaultValue: `Could not ${label}: ${err.message}`,
            })
          : translate("filesPage.error.actionFailed", {
              action: label,
              defaultValue: `Could not ${label}.`,
            }),
      );
    };
    return {
      selectDiskFile: (entry, shift) =>
        latest.current.picker?.onSelectDiskFile(entry, shift),
      unzipFile: (file) => latest.current.picker?.onUnzipFile(file),
      selectFile: (id, shiftKey, ctrlKey) =>
        latest.current.onSelectFile(id, shiftKey, ctrlKey),
      activateFile: (file, canOpen, shiftKey, ctrlKey) => {
        const { onSelectFile, onOpenFile, selectedFileIds } = latest.current;
        if (!touchSelectionRef.current) {
          onSelectFile(file.id, shiftKey, ctrlKey);
        } else if (selectedFileIds.size > 0) {
          onSelectFile(file.id, false, true);
        } else if (canOpen) {
          onOpenFile(file);
        }
      },
      toggleFile: (id) => latest.current.onSelectFile(id, false, true),
      openFolder: (id) => latest.current.onOpenFolder(id),
      openFile: (file) => latest.current.onOpenFile(file),
      openDiskFile: (entry) => latest.current.onOpenDiskFile?.(entry),
      startProcessing: (folder) => latest.current.onStartProcessing?.(folder),
      retryFile: (name) => latest.current.onRetryFile?.(name),
      revertFile: (name) => latest.current.onRevertFile?.(name),
      requestRevertAll: (folder) => latest.current.onRequestRevertAll?.(folder),
      reportError: (err, label) => reportDrop(err, label),
      renameFolder: (folder) => latest.current.onRenameFolder?.(folder),
      deleteFolder: (folder) => latest.current.onDeleteFolder?.(folder),
      changeFolderAppearance: (folderId, appearance) =>
        latest.current.onChangeFolderAppearance?.(folderId, appearance),
      dropFilesOnFolder: (fileIds, target) => {
        Promise.resolve(latest.current.onMoveFiles?.(fileIds, target)).catch(
          (err) => reportDrop(err, "move files into folder"),
        );
      },
      dropFolderOnFolder: (folderId, target) => {
        Promise.resolve(latest.current.onMoveFolder?.(folderId, target)).catch(
          (err) => reportDrop(err, "move folder"),
        );
      },
      removeFile: (id) => latest.current.onRemoveFiles?.([id]),
      requestMoveFile: (id) => {
        const selected = latest.current.selectedFileIds;
        latest.current.onPromptMoveFiles?.(
          selected.has(id) ? Array.from(selected) : [id],
        );
      },
      fileDragPayload: (id) => {
        const selected = latest.current.selectedFileIds;
        return serialiseFilesPageDragPayload({
          kind: "files",
          fileIds: selected.has(id) ? Array.from(selected) : [id],
        });
      },
      saveToServer: (file) => latest.current.onSaveToServer?.(file),
      versionHistory: (file) => latest.current.onVersionHistory?.(file),
      downloadFile: (file) => latest.current.onDownloadFile?.(file),
      renameFile: (file) => latest.current.onRenameFile?.(file),
      duplicateFile: (file) => latest.current.onDuplicateFile?.(file),
    };
  }, []);

  if (loading && entries.length === 0) {
    return (
      <SkeletonGrid
        viewMode={viewMode}
        selectionColumn={Boolean(props.picker)}
      />
    );
  }

  const emptyState =
    entries.length === 0 ? (
      <EmptyState
        tab={currentTab}
        searchActive={searchActive}
        serverReachable={serverReachable}
        onUpload={onEmptyUpload}
        newFolderControl={emptyNewFolderControl}
      />
    ) : null;

  if (viewMode === "list" && (entries.length > 0 || searchActive)) {
    return (
      <ListView
        {...props}
        touchSelection={touchSelection}
        actions={actions}
        policyBadges={policyBadges}
        processingBlock={processingBlock}
        emptyState={emptyState}
      />
    );
  }
  if (emptyState) return emptyState;
  return (
    <GridView
      {...props}
      touchSelection={touchSelection}
      actions={actions}
      policyBadges={policyBadges}
      processingBlock={processingBlock}
    />
  );
}

function SkeletonGrid({
  viewMode,
  selectionColumn,
}: {
  viewMode: FilesPageViewMode;
  selectionColumn: boolean;
}) {
  const placeholders = Array.from({ length: 6 });
  if (viewMode === "list") {
    return (
      <div
        className="files-page-list files-page-list--adaptive"
        role="grid"
        aria-busy="true"
      >
        {placeholders.map((_, i) => (
          <div key={i} className="files-page-list-row files-page-skeleton-row">
            {selectionColumn && <span />}
            <span
              className="files-page-skeleton-bar"
              style={{ width: "60%" }}
            />
            <span
              className="files-page-skeleton-bar files-page-col-type"
              style={{ width: "40%" }}
            />
            <span
              className="files-page-skeleton-bar files-page-col-size"
              style={{ width: "50%" }}
            />
            <span
              className="files-page-skeleton-bar files-page-col-date"
              style={{ width: "55%" }}
            />
            <span />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="files-page-grid" role="list" aria-busy="true">
      {placeholders.map((_, i) => (
        <div key={i} className="files-page-card files-page-skeleton-card">
          <div className="files-page-card-thumb files-page-skeleton-bar" />
          <div className="files-page-card-body">
            <div
              className="files-page-skeleton-bar"
              style={{ height: "0.9rem", width: "70%" }}
            />
            <div
              className="files-page-skeleton-bar"
              style={{ height: "0.7rem", width: "40%", marginTop: "0.4rem" }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

interface EmptyStateProps {
  tab?: "all" | "cloud" | "recent" | "shared" | "sharedByMe";
  /** When true the empty list is the result of a filter, not a bare folder. */
  searchActive?: boolean;
  /** Switches the cloud empty-state copy. */
  serverReachable?: boolean;
  /** CTA handlers; absent => button hidden. */
  onUpload?: () => void;
  /** Absent => no New folder CTA. */
  newFolderControl?: React.ReactNode;
}

function EmptyState({
  tab = "all",
  searchActive = false,
  serverReachable = true,
  onUpload,
  newFolderControl,
}: EmptyStateProps) {
  const { t } = useTranslation();

  if (searchActive) {
    return (
      <div className="files-page-empty">
        <span className="files-page-empty-icon">
          <Icon name="search" size={"2.5rem"} />
        </span>
        <div className="files-page-empty-title">
          {t("filesPage.empty.noResults.title", "No matching files")}
        </div>
        <div className="files-page-empty-hint">
          {t(
            "filesPage.empty.noResults.hint",
            "No files in this folder match your filter. Try a different term or clear the filter.",
          )}
        </div>
      </div>
    );
  }

  const { titleKey, titleFallback, hintKey, hintFallback } = (() => {
    switch (tab) {
      case "cloud":
        return serverReachable
          ? {
              titleKey: "filesPage.empty.cloud.title",
              titleFallback: "No cloud files yet",
              hintKey: "filesPage.empty.cloud.hint",
              hintFallback:
                "Upload a file to start, or create a folder to organise.",
            }
          : {
              titleKey: "filesPage.empty.cloud.offlineTitle",
              titleFallback: "No cached cloud files",
              hintKey: "filesPage.empty.cloud.offlineHint",
              hintFallback: "Reconnect to load your cloud library.",
            };
      case "recent":
        return {
          titleKey: "filesPage.empty.recent.title",
          titleFallback: "Nothing modified yet",
          hintKey: "filesPage.empty.recent.hint",
          hintFallback: "Files you open or edit will appear here.",
        };
      case "shared":
        return {
          titleKey: "filesPage.empty.shared.title",
          titleFallback: "Nothing shared with you",
          hintKey: "filesPage.empty.shared.hint",
          hintFallback: "When someone shares a file via link, it appears here.",
        };
      case "sharedByMe":
        return {
          titleKey: "filesPage.empty.sharedByMe.title",
          titleFallback: "You haven't shared any files yet",
          hintKey: "filesPage.empty.sharedByMe.hint",
          hintFallback:
            "Create a share link or invite a teammate from any of your files to see it here.",
        };
      case "all":
      default:
        return {
          titleKey: "filesPage.empty.title",
          titleFallback: "This folder is empty",
          hintKey: "filesPage.empty.hint",
          hintFallback:
            "Drop PDFs anywhere on this page to upload, or use the New folder button to organise your files.",
        };
    }
  })();

  const readOnlyTab =
    tab === "recent" || tab === "shared" || tab === "sharedByMe";
  const showUpload = Boolean(onUpload) && !readOnlyTab;
  const showCreateFolder = Boolean(newFolderControl) && !readOnlyTab;
  const showCtas = showUpload || showCreateFolder;
  return (
    <div className="files-page-empty">
      <span className="files-page-empty-icon">
        <Icon name="folder" size={"2.5rem"} />
      </span>
      <div className="files-page-empty-title">{t(titleKey, titleFallback)}</div>
      <div className="files-page-empty-hint">{t(hintKey, hintFallback)}</div>
      {showCtas && (
        <div className="files-page-empty-actions">
          {showUpload && (
            <Button
              size="md"
              leftSection={<Icon name="file-up" size={20} />}
              onClick={onUpload}
            >
              {t("filesPage.empty.uploadCta", "Upload files")}
            </Button>
          )}
          {showCreateFolder && newFolderControl}
        </div>
      )}
    </div>
  );
}

type FileGridLayoutProps = FileGridProps & {
  touchSelection: boolean;
  actions: FileGridActions;
  policyBadges: Map<string, FileItemPolicyRef[]>;
  processingBlock: string | null;
};

function GridView({
  picker,
  currentTab,
  entries,
  selectedFileIds,
  activeWorkspaceFileIds,
  onSaveToServer,
  onVersionHistory,
  onDownloadFile,
  onRenameFile,
  onDuplicateFile,
  saveToServerDisabledReason,
  serverReachable,
  touchSelection,
  actions,
  policyBadges,
  processingBlock,
}: FileGridLayoutProps) {
  const { range, padTop, padBottom, setContainer } = useVirtualFileRows(
    entries.length,
    rowHeightPx(true),
    true,
  );
  return (
    // Cards contain menus and checkboxes; retain list semantics and name selected cards explicitly.
    <div className="files-page-grid" role="list" ref={setContainer}>
      {padTop > 0 && (
        <div
          aria-hidden="true"
          className="files-page-virtual-pad"
          style={{ height: padTop }}
        />
      )}
      {entries.slice(range.start, range.end).map((entry) => {
        if (entry.kind === "folder" && entry.folder) {
          return (
            <FolderCard
              key={`folder-${entry.folder.id}`}
              selectionOnly={Boolean(picker)}
              folder={entry.folder}
              fileCount={entry.folderFileCount ?? 0}
              parentPath={entry.parentPath}
              serverReachable={serverReachable ?? false}
              processingBlock={processingBlock}
              actions={actions}
            />
          );
        }
        if (entry.kind === "diskFile" && entry.disk) {
          return (
            <DiskFileCard
              key={`disk-${entry.disk.path}`}
              selectionOnly={Boolean(picker)}
              isSelected={picker?.selectedDiskPaths.has(entry.disk.path)}
              disabledReason={picker?.disabledReason(entry)}
              entry={entry.disk}
              state={entry.diskState}
              locked={entry.processingLocked ?? false}
              hasOriginal={entry.hasOriginal}
              actions={actions}
            />
          );
        }
        if (entry.kind === "file" && entry.file) {
          return (
            <FileCard
              key={`file-${entry.file.id}`}
              selectionOnly={Boolean(picker)}
              disabledReason={picker?.disabledReason(entry)}
              folderPicker={picker?.foldersOnly}
              file={entry.file}
              date={libraryFileDate(entry.file, currentTab)}
              parentPath={entry.parentPath}
              processingState={entry.diskState}
              locked={entry.processingLocked ?? false}
              isSelected={selectedFileIds.has(entry.file.id)}
              isInWorkspace={
                activeWorkspaceFileIds?.has(entry.file.id) ?? false
              }
              multiSelectActive={
                !picker?.foldersOnly &&
                (Boolean(picker) ||
                  (touchSelection && selectedFileIds.size > 0))
              }
              touchSelection={touchSelection}
              downloadAvailable={Boolean(onDownloadFile)}
              renameAvailable={Boolean(onRenameFile)}
              duplicateAvailable={Boolean(onDuplicateFile)}
              saveToServerAvailable={Boolean(onSaveToServer)}
              versionHistoryAvailable={Boolean(onVersionHistory)}
              saveToServerDisabledReason={saveToServerDisabledReason}
              badges={policyBadges.get(entry.file.id) ?? NO_BADGES}
              actions={actions}
            />
          );
        }
        return null;
      })}
      {padBottom > 0 && (
        <div
          aria-hidden="true"
          className="files-page-virtual-pad"
          style={{ height: padBottom }}
        />
      )}
    </div>
  );
}

interface FolderItemProps {
  selectionOnly?: boolean;
  selectionColumn?: boolean;
  folder: FolderRecord;
  fileCount: number;

  parentPath?: string;
  serverReachable: boolean;
  processingBlock: string | null;
  actions: FileGridActions;
}

const FolderCard = React.memo(function FolderCard({
  selectionOnly,
  folder,
  fileCount,
  parentPath,
  serverReachable,
  processingBlock,
  actions,
}: FolderItemProps) {
  const { t } = useTranslation();
  const onOpen = () => actions.openFolder(folder.id);
  // Mounted folders are managed on disk; only server folders can be offline.
  const kind = folderKind(folder);
  const {
    stateFor: processingStateFor,
    enable: enableProcessing,
    disable: disableProcessing,
    remove: removeProcessingFolder,
    sweep: sweepProcessing,
    listFiles: listProcessingFiles,
  } = useProcessingFolders();
  const processing = processingStateFor(folder);

  const resumeProcessing = (label: string) =>
    Promise.resolve(enableProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const stopProcessing = (label: string) =>
    Promise.resolve(disableProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const runProcessing = (label: string) =>
    Promise.resolve(sweepProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const removeProcessing = (label: string) =>
    Promise.resolve(removeProcessingFolder(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const editsDisabled = kind === "server" && !serverReachable;
  const editsHidden = kind === "local";
  const offlineHint = t(
    "filesPage.offlineNoFolderEdits",
    "Offline - folder changes are disabled.",
  );
  const kebabRef = useRef<HTMLButtonElement>(null);
  const { handlers: dropHandlers, isOver: isDropTarget } = useDropTarget({
    dragType: FILES_PAGE_DRAG_TYPE,
    onDrop: (e) => {
      const payload = parseFilesPageDragPayload(e.dataTransfer);
      if (!payload) return;
      if (payload.kind === "files") {
        actions.dropFilesOnFolder(payload.fileIds, folder.id);
      } else if (payload.kind === "folder") {
        actions.dropFolderOnFolder(payload.folderId, folder.id);
      }
    },
  });

  return (
    <div
      role="listitem"
      tabIndex={0}
      draggable={!selectionOnly}
      onDragStart={(e) => {
        e.dataTransfer.setData(
          FILES_PAGE_DRAG_TYPE,
          serialiseFilesPageDragPayload({
            kind: "folder",
            folderId: folder.id,
          }),
        );
        e.dataTransfer.effectAllowed = "move";
      }}
      {...(selectionOnly ? {} : dropHandlers)}
      className={`files-page-card is-folder${isDropTarget ? " is-drop-target" : ""} ${privateContentClassName}`}
      onClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        kebabRef.current?.click();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
    >
      <div
        className="files-page-card-thumb"
        style={{
          background: `linear-gradient(135deg, color-mix(in srgb, ${folder.color ?? "var(--c-primary)"} 18%, var(--c-surface)), color-mix(in srgb, ${folder.color ?? "var(--c-primary)"} 6%, var(--c-surface)))`,
        }}
      >
        <FolderThumbnail
          color={folder.color}
          fileCount={fileCount}
          iconGlyph={findFolderIcon(folder.icon)?.glyph}
        />
        <div className="files-page-card-origin">
          <FolderOriginBadge folder={folder} />
        </div>
      </div>
      <div className="files-page-card-body">
        <div className="files-page-card-name" title={folder.name}>
          {folder.name}
        </div>
        {parentPath && (
          <div className="files-page-card-path" title={parentPath}>
            {t("filesPage.inPath", "in {{path}}", { path: parentPath })}
          </div>
        )}
        <div className="files-page-card-meta">
          {processing ? (
            <>
              <FolderProcessingTag enabled={processing.enabled} />
              {fileCount > 0 && (
                <span>
                  {" · "}
                  {t("filesPage.folderItems", "{{count}} items", {
                    count: fileCount,
                  })}
                </span>
              )}
            </>
          ) : fileCount === 0 ? (
            t("filesPage.folder", "Folder")
          ) : (
            t("filesPage.folderItems", "{{count}} items", {
              count: fileCount,
            })
          )}
        </div>
        {processing && !selectionOnly && (
          <ProcessingFolderStats
            recordId={processing.id}
            listFiles={listProcessingFiles}
          />
        )}
      </div>
      <div
        className="files-page-card-actions"
        onClick={(e) => e.stopPropagation()}
      >
        {!selectionOnly && (
          <FolderMenu
            folder={folder}
            processing={processing}
            continuous={kind === "virtual"}
            isMount={editsHidden}
            canUnmount={folder.parentFolderId === null}
            editsDisabled={editsDisabled}
            editsDisabledHint={offlineHint}
            processingBlock={processingBlock}
            variant="kebab"
            triggerRef={kebabRef}
            onOpen={onOpen}
            onStartProcessing={() => actions.startProcessing(folder)}
            onRunProcessing={() => void runProcessing("process folder now")}
            onStopProcessing={() =>
              void stopProcessing("pause processing folder")
            }
            onResumeProcessing={() =>
              void resumeProcessing("resume processing")
            }
            onRemoveProcessing={() =>
              void removeProcessing("remove processing folder")
            }
            onEditProcessing={() => actions.startProcessing(folder)}
            onRevertAll={
              kind === "local"
                ? () => actions.requestRevertAll(folder)
                : undefined
            }
            onRename={() => actions.renameFolder(folder)}
            onChangeAppearance={(appearance) =>
              actions.changeFolderAppearance(folder.id, appearance)
            }
            onDelete={() => actions.deleteFolder(folder)}
          />
        )}
      </div>
    </div>
  );
});

/** Put actionable states first because narrow rows clip the breakdown. */
function ProcessingFolderStats({
  recordId,
  listFiles,
  variant = "card",
}: {
  recordId: string;
  listFiles: (recordId: string) => Promise<{ state: string }[]>;
  variant?: "card" | "row";
}) {
  const { t } = useTranslation();
  const counts = useProcessingFolderCounts(recordId, listFiles);
  if (!counts) return null;
  const labels = {
    done: t("filesPage.diskState.done", "Ready"),
    processing: t("filesPage.diskState.processing", "Processing"),
    failed: t("filesPage.diskState.failed", "Failed"),
    waiting: t("filesPage.diskState.waiting", "Queued"),
  } as const;
  const order =
    variant === "row"
      ? (["failed", "done", "processing", "waiting"] as const)
      : (["done", "processing", "failed", "waiting"] as const);
  const parts = order.filter((state) => (counts[state] ?? 0) > 0);
  if (parts.length === 0) return null;
  return (
    <div
      className={`files-page-folder-stats${variant === "row" ? " is-row" : ""}`}
      title={parts
        .map((state) => `${counts[state]} ${labels[state]}`)
        .join(" · ")}
    >
      {parts.map((state) => (
        <span key={state} className={`files-page-folder-stat is-${state}`}>
          {counts[state]} {labels[state]}
        </span>
      ))}
    </div>
  );
}

function useLockedHint(state?: DiskFileState): string {
  const { t } = useTranslation();
  return state === "processing"
    ? t(
        "filesPage.diskState.processingHint",
        "Processing - available when it finishes",
      )
    : t(
        "filesPage.diskState.waitingHint",
        "Queued for processing - available when its folder has run it",
      );
}

function FileStateBadge({
  state,
  onRetry,
}: {
  state?: DiskFileState;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  if (!state) return null;
  if (state === "done") {
    return (
      <span className="files-page-state-badge is-done">
        <Icon name="circle-check-big" size="0.85rem" />
        {t("filesPage.diskState.done", "Ready")}
      </span>
    );
  }
  if (state === "processing") {
    return (
      <span className="files-page-state-badge">
        <Loader size="0.7rem" />
        {t("filesPage.diskState.processing", "Processing")}
      </span>
    );
  }
  if (state === "failed") {
    const failed = t("filesPage.diskState.failed", "Failed");
    if (!onRetry) {
      return <span className="files-page-state-badge is-failed">{failed}</span>;
    }
    const retryHint = t("filesPage.diskState.retryHint", "Run this file again");
    return (
      <button
        type="button"
        className="files-page-state-badge is-failed files-page-state-retry"
        onClick={(e) => {
          e.stopPropagation();
          onRetry();
        }}
        title={retryHint}
        aria-label={`${failed}: ${retryHint}`}
      >
        {/* Reserve both labels' widths to prevent a hover layout shift. */}
        <span className="files-page-state-retry-rest" aria-hidden="true">
          {failed}
        </span>
        <span className="files-page-state-retry-hover" aria-hidden="true">
          <Icon name="rotate-ccw" size="0.8rem" />
          {t("filesPage.diskState.retry", "Retry")}
        </span>
      </button>
    );
  }
  return (
    <span className="files-page-state-badge">
      {t("filesPage.diskState.waiting", "Queued")}
    </span>
  );
}

/** Stable empty value so badge-less rows keep identical props across renders. */
const NO_BADGES: FileItemPolicyRef[] = [];

interface FileActionsMenuProps {
  selectionOnly?: boolean;
  file: StirlingFileStub;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  locked?: boolean;
  downloadAvailable: boolean;
  renameAvailable: boolean;
  duplicateAvailable: boolean;

  saveToServerAvailable: boolean;

  versionHistoryAvailable: boolean;

  saveToServerDisabledReason?: string | null;
  actions: FileGridActions;
}

function FileActionsMenu({
  selectionOnly,
  file,
  triggerRef,
  locked = false,
  downloadAvailable,
  renameAvailable,
  duplicateAvailable,
  saveToServerAvailable,
  versionHistoryAvailable,
  saveToServerDisabledReason,
  actions,
}: FileActionsMenuProps) {
  const { t } = useTranslation();
  const terminology = useFileActionTerminology();
  const downloadIcon = useFileActionIcons().download;
  const showSaveToServer =
    saveToServerAvailable &&
    (file.remoteStorageId == null ||
      (file.remoteOwnedByCurrentUser === true &&
        !file.remoteSharedViaLink &&
        !file.id.startsWith("server-")));
  const showVersionHistory =
    versionHistoryAvailable && (file.versionNumber ?? 1) > 1;
  if (selectionOnly) {
    if (!file.name.toLowerCase().endsWith(".zip")) return null;
    return (
      <Tooltip label={t("fileManager.unzip", "Unzip")} withinPortal>
        <ActionIcon
          variant="tertiary"
          aria-label={t("fileManager.unzip", "Unzip")}
          onClick={(event) => {
            event.stopPropagation();
            actions.unzipFile(file);
          }}
        >
          <Icon name="archive-restore" size={20} />
        </ActionIcon>
      </Tooltip>
    );
  }

  return (
    <Menu shadow="md" position="bottom-end" withinPortal width={220}>
      <Menu.Target>
        <ActionIcon
          ref={triggerRef}
          variant="tertiary"
          size="sm"
          onClick={(e) => e.stopPropagation()}
          aria-label={t("filesPage.fileMenu", "File actions")}
          data-testid="file-card-actions"
        >
          <Icon name="ellipsis-vertical" size={20} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          disabled={locked}
          leftSection={<Icon name="external-link" size={20} />}
          onClick={(e) => {
            e.stopPropagation();
            if (!locked) actions.openFile(file);
          }}
        >
          {t("filesPage.addToWorkspace", "Add to workspace")}
        </Menu.Item>
        <OpenInNewWindowMenuItem file={file} disabled={locked} />
        <RevealInFileManagerMenuItem path={file.localFilePath} />
        {!isBrowserOnlyFile(file) && (
          <Menu.Item
            leftSection={<Icon name="folder-input" size={20} />}
            onClick={(e) => {
              e.stopPropagation();
              actions.requestMoveFile(file.id);
            }}
            data-testid="file-menu-move-to"
          >
            {t("filesPage.moveTo", "Move to…")}
          </Menu.Item>
        )}

        {(downloadAvailable || renameAvailable || duplicateAvailable) && (
          <Menu.Divider />
        )}
        {downloadAvailable && (
          <Menu.Item
            leftSection={<Icon name={downloadIcon} size={20} />}
            onClick={(e) => {
              e.stopPropagation();
              actions.downloadFile(file);
            }}
            data-testid="file-menu-download"
          >
            {terminology.download}
          </Menu.Item>
        )}
        {renameAvailable && (
          <Menu.Item
            leftSection={<Icon name="file-pen" size={20} />}
            onClick={(e) => {
              e.stopPropagation();
              actions.renameFile(file);
            }}
            data-testid="file-menu-rename"
          >
            {t("filesPage.rename", "Rename")}
          </Menu.Item>
        )}
        {duplicateAvailable && (
          <Menu.Item
            leftSection={<Icon name="copy" size={20} />}
            onClick={(e) => {
              e.stopPropagation();
              actions.duplicateFile(file);
            }}
            data-testid="file-menu-duplicate"
          >
            {t("filesPage.duplicate", "Duplicate")}
          </Menu.Item>
        )}

        {(showSaveToServer || showVersionHistory) && <Menu.Divider />}

        {showSaveToServer && (
          <Tooltip
            label={saveToServerDisabledReason}
            disabled={!saveToServerDisabledReason}
            withinPortal
            position="left"
            multiline
            w={240}
          >
            <Menu.Item
              leftSection={<Icon name="cloud-upload" size={20} />}
              disabled={Boolean(saveToServerDisabledReason)}
              onClick={(e) => {
                e.stopPropagation();
                actions.saveToServer(file);
              }}
              style={
                saveToServerDisabledReason
                  ? { pointerEvents: "auto" }
                  : undefined
              }
            >
              {file.remoteStorageId != null
                ? t("fileSidebar.fileItem.updateOnServer", "Update on server")
                : t("filesPage.addToLibrary", "Add to Stirling library…")}
            </Menu.Item>
          </Tooltip>
        )}
        {showVersionHistory && (
          <Menu.Item
            leftSection={<Icon name="rotate-ccw-clock" size={20} />}
            onClick={(e) => {
              e.stopPropagation();
              actions.versionHistory(file);
            }}
          >
            {t("filesPage.versionHistory", "Version history")}
          </Menu.Item>
        )}

        <Menu.Divider />
        <Menu.Item
          color="red"
          leftSection={<Icon name="trash" size={20} />}
          onClick={(e) => {
            e.stopPropagation();
            actions.removeFile(file.id);
          }}
        >
          {t("filesPage.remove", "Delete")}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

interface FileCardProps {
  date: number;
  folderPicker?: boolean;
  selectionOnly?: boolean;
  disabledReason?: string;
  file: StirlingFileStub;
  isSelected: boolean;
  isInWorkspace: boolean;

  parentPath?: string;

  multiSelectActive: boolean;
  touchSelection: boolean;

  downloadAvailable: boolean;
  renameAvailable: boolean;
  duplicateAvailable: boolean;

  saveToServerAvailable: boolean;

  versionHistoryAvailable: boolean;

  saveToServerDisabledReason?: string | null;
  badges: FileItemPolicyRef[];
  processingState?: DiskFileState;
  /** The folder still owes this file a run; see FilesPageEntry.processingLocked. */
  locked?: boolean;
  actions: FileGridActions;
}

const FileCard = React.memo(function FileCard({
  date,
  folderPicker,
  selectionOnly,
  disabledReason,
  file,
  parentPath,
  isSelected,
  isInWorkspace,
  multiSelectActive,
  touchSelection,
  downloadAvailable,
  renameAvailable,
  duplicateAvailable,
  saveToServerAvailable,
  versionHistoryAvailable,
  saveToServerDisabledReason,
  badges,
  processingState,
  locked = false,
  actions,
}: FileCardProps) {
  const { t } = useTranslation();
  const lockedHint = useLockedHint(processingState);
  const cardRef = useRef<HTMLDivElement>(null);
  const fileSize = useMemo(() => formatFileSize(file.size), [file.size]);
  const fileDate = useMemo(() => getFileDate({ lastModified: date }), [date]);

  const longPress = useLongPress(() => {
    if (!disabledReason) actions.toggleFile(file.id);
  }, touchSelection);
  const onClick = useCallback(
    (e: React.MouseEvent) => {
      if (longPress.consumeGesture() || disabledReason) return;
      actions.activateFile(file, !locked, e.shiftKey, e.metaKey || e.ctrlKey);
    },
    [actions, file, disabledReason, locked, longPress],
  );
  const onDoubleClick = useCallback(() => {
    if (!locked && !disabledReason) actions.openFile(file);
  }, [actions, file, disabledReason, locked]);

  const handleDragStart = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.dataTransfer.setData(
        FILES_PAGE_DRAG_TYPE,
        actions.fileDragPayload(file.id),
      );
      e.dataTransfer.effectAllowed = "move";
    },
    [actions, file.id],
  );

  const extension = detectFileExtension(file.name).toUpperCase();
  const isPdf = extension === "PDF";
  const resolvedThumbnail = useLazyThumbnail(
    file.id,
    file.size,
    file.thumbnailUrl,
    file.processedFile?.isEncrypted,
  );

  const kebabRef = useRef<HTMLButtonElement>(null);
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      if (longPress.consumeGesture()) return;
      if (!isSelected) onClick(e);
      kebabRef.current?.click();
    },
    [isSelected, onClick, longPress],
  );

  return (
    <div
      ref={cardRef}
      role="listitem"
      aria-label={
        isSelected
          ? t("filesPage.selectedFile", "{{name}}, selected", {
              name: file.name,
            })
          : file.name
      }
      tabIndex={0}
      draggable={!selectionOnly}
      aria-disabled={Boolean(disabledReason)}
      onDragStart={handleDragStart}
      {...longPress.handlers}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={handleContextMenu}
      onKeyDown={(e) => {
        if (e.key === " " && selectionOnly) {
          e.preventDefault();
          if (!disabledReason) actions.selectFile(file.id, e.shiftKey, true);
        }
        if (e.target === e.currentTarget && e.key === "Enter") onDoubleClick();
      }}
      className={`files-page-card${isSelected ? " is-selected" : ""}${isInWorkspace ? " is-in-workspace" : ""}${locked ? " is-locked" : ""} ${privateContentClassName}`}
      title={disabledReason ?? (locked ? lockedHint : undefined)}
    >
      {isInWorkspace && (
        <span
          className="files-page-card-open-badge"
          aria-label={t("filesPage.inWorkspaceAria", "Already in workspace")}
        >
          <span className="files-page-card-open-dot" />
          {t("filesPage.inWorkspace", "Open")}
        </span>
      )}

      {multiSelectActive && (
        <div className="files-page-card-selector">
          <Checkbox
            disabled={Boolean(disabledReason)}
            checked={isSelected}
            onClick={(e) => {
              e.stopPropagation();
              actions.selectFile(file.id, false, true);
            }}
            onChange={() => {
              /* handled by onClick */
            }}
            aria-label={t("filesPage.selectFile", "Select file {{name}}", {
              name: file.name,
            })}
          />
        </div>
      )}
      <div className="files-page-card-thumb">
        {resolvedThumbnail ? (
          // draggable={false} so card's onDragStart fires, not native image drag.
          <img src={resolvedThumbnail} alt="" draggable={false} />
        ) : (
          <div className="files-page-card-thumb-fallback">
            {isPdf ? (
              <Icon name="file-pdf" size={"2rem"} />
            ) : (
              <Icon name="file" size={"2rem"} />
            )}
            <span>{extension || t("filesPage.file", "File")}</span>
          </div>
        )}
        <div className="files-page-card-origin">
          <FileOriginBadge
            origin={getFileOrigin(file)}
            onDisk={Boolean(file.localFilePath)}
            fromOneDrive={Boolean(file.cloudOrigin)}
            compact
          />
          <DiskLinkBadge file={file} compact />
        </div>
        <FileStateBadge
          state={processingState}
          onRetry={
            selectionOnly ? undefined : () => actions.retryFile(file.name)
          }
        />
      </div>
      <div className="files-page-card-body">
        <div className="files-page-card-name" title={file.name}>
          {file.name}
        </div>
        {parentPath && (
          <div className="files-page-card-path" title={parentPath}>
            {t("filesPage.inPath", "in {{path}}", { path: parentPath })}
          </div>
        )}
        <div className="files-page-card-meta">
          <span>{fileSize}</span>
          <span className="files-page-card-meta-sep" aria-hidden="true">
            ·
          </span>
          <span>{fileDate}</span>
          <PolicyBadgeRow policies={badges} />
        </div>
      </div>
      <div className="files-page-card-actions">
        {!folderPicker && (
          <FileActionsMenu
            selectionOnly={selectionOnly}
            file={file}
            triggerRef={kebabRef}
            locked={locked}
            downloadAvailable={downloadAvailable}
            renameAvailable={renameAvailable}
            duplicateAvailable={duplicateAvailable}
            saveToServerAvailable={saveToServerAvailable}
            versionHistoryAvailable={versionHistoryAvailable}
            saveToServerDisabledReason={saveToServerDisabledReason}
            actions={actions}
          />
        )}
      </div>
    </div>
  );
});

/** Grid rows must own cells: wrap checkboxes, sort controls and menus in gridcell/columnheader elements. */
function ListView({
  picker,
  currentTab,
  entries,
  selectedFileIds,
  activeWorkspaceFileIds,
  onSetSelection,
  onSaveToServer,
  onVersionHistory,
  onDownloadFile,
  onRenameFile,
  onDuplicateFile,
  saveToServerDisabledReason,
  sortMode,
  onChangeSortMode,
  serverReachable,
  touchSelection,
  actions,
  policyBadges,
  processingBlock,
  emptyState,
}: FileGridLayoutProps & { emptyState?: React.ReactNode }) {
  const { t } = useTranslation();

  // Reaching a pick limit leaves the header mixed while other eligible files remain unselected.
  const selectableEntries = entries.filter(
    (entry) => !picker || picker.isEligible(entry),
  );
  const visibleFileIds = selectableEntries.flatMap((entry) =>
    entry.file ? [entry.file.id] : [],
  );
  const visibleDiskFiles = picker
    ? selectableEntries.flatMap((entry) => (entry.disk ? [entry.disk] : []))
    : [];
  const visibleCount = visibleFileIds.length + visibleDiskFiles.length;
  const selectedCount =
    visibleFileIds.filter((id) => selectedFileIds.has(id)).length +
    visibleDiskFiles.filter((disk) => picker?.selectedDiskPaths.has(disk.path))
      .length;
  const allSelected = visibleCount > 0 && selectedCount === visibleCount;
  const someSelected = selectedCount > 0 && !allSelected;

  const sortIndicator = (asc: FilesPageSortMode, desc: FilesPageSortMode) => {
    if (sortMode === asc) return " ↑";
    if (sortMode === desc) return " ↓";
    return "";
  };

  const headerProps = (asc: FilesPageSortMode, desc: FilesPageSortMode) => ({
    role: "button",
    tabIndex: onChangeSortMode ? 0 : undefined,
    "data-sortable": onChangeSortMode ? "true" : undefined,
    onClick: () => {
      if (!onChangeSortMode) return;
      onChangeSortMode(sortMode === asc ? desc : asc);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (!onChangeSortMode) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onChangeSortMode(sortMode === asc ? desc : asc);
      }
    },
  });

  const selectAll =
    onSetSelection && visibleCount > 0 ? (
      <Checkbox
        checked={allSelected}
        indeterminate={someSelected}
        disabled={picker?.selectionDisabled}
        onChange={(event) => {
          // A click clears the native mixed state even when the pick limit prevents a selection change.
          event.currentTarget.indeterminate = someSelected;
          if (picker) {
            const next = new Set(selectedFileIds);
            for (const id of visibleFileIds) {
              if (allSelected) next.delete(id);
              else next.add(id);
            }
            onSetSelection(next);
            picker.onSetDiskSelection(allSelected ? [] : visibleDiskFiles);
          } else {
            onSetSelection(allSelected ? new Set() : new Set(visibleFileIds));
          }
        }}
        aria-label={
          allSelected
            ? t("filesPage.deselectAll", "Clear selection")
            : t("filesPage.selectAll", "Select all")
        }
      />
    ) : null;

  // Touch selection toggles on tap, so its rows gain checkboxes from the first pick.
  const touchSelecting = touchSelection && selectedFileIds.size > 0;
  const selectionColumn = Boolean(picker) || touchSelecting;

  const { range, padTop, padBottom, setContainer } = useVirtualFileRows(
    entries.length,
    rowHeightPx(false),
    false,
  );
  return (
    <div
      className={`files-page-list files-page-list--adaptive${touchSelecting ? " files-page-list--selection-column" : ""}`}
      role="grid"
      ref={setContainer}
    >
      <div className="files-page-list-row is-header" role="row">
        {selectionColumn &&
          (selectAll ? (
            <span role="columnheader">{selectAll}</span>
          ) : (
            <span aria-hidden="true" />
          ))}
        <span role="columnheader" className="files-page-list-name-header">
          {/* The thumbnail's slot, so the checkbox sits over the file icons and Name over the file names. */}
          {!selectionColumn && (
            <span className="files-page-list-thumb">{selectAll}</span>
          )}
          <span {...headerProps("name-asc", "name-desc")}>
            {t("filesPage.column.name", "Name")}
            {sortIndicator("name-asc", "name-desc")}
          </span>
        </span>
        <span role="columnheader" className="files-page-col-type">
          {t("filesPage.column.type", "Type")}
        </span>
        <span role="columnheader" className="files-page-col-size">
          <span {...headerProps("size-asc", "size-desc")}>
            {t("filesPage.column.size", "Size")}
            {sortIndicator("size-asc", "size-desc")}
          </span>
        </span>
        <span role="columnheader" className="files-page-col-date">
          <span {...headerProps("modified-asc", "modified-desc")}>
            {currentTab === "recent"
              ? t("filesPage.column.added", "Added")
              : t("filesPage.column.modified", "Modified")}
            {sortIndicator("modified-asc", "modified-desc")}
          </span>
        </span>
        {!picker && (
          <span role="columnheader" className="files-page-list-status">
            {t("filesPage.column.status", "Status")}
          </span>
        )}
        <span aria-hidden="true" />
      </div>
      {padTop > 0 && (
        <div
          aria-hidden="true"
          className="files-page-virtual-pad"
          style={{ height: padTop }}
        />
      )}
      {emptyState && (
        <div role="row">
          <div role="gridcell">{emptyState}</div>
        </div>
      )}
      {entries.slice(range.start, range.end).map((entry) => {
        if (entry.kind === "folder" && entry.folder) {
          return (
            <FolderRow
              key={`folder-${entry.folder.id}`}
              selectionOnly={Boolean(picker)}
              selectionColumn={selectionColumn}
              folder={entry.folder}
              fileCount={entry.folderFileCount ?? 0}
              parentPath={entry.parentPath}
              serverReachable={serverReachable ?? false}
              processingBlock={processingBlock}
              actions={actions}
            />
          );
        }
        if (entry.kind === "diskFile" && entry.disk) {
          return (
            <DiskFileRow
              key={`disk-${entry.disk.path}`}
              selectionOnly={Boolean(picker)}
              selectionColumn={selectionColumn}
              isSelected={picker?.selectedDiskPaths.has(entry.disk.path)}
              disabledReason={picker?.disabledReason(entry)}
              entry={entry.disk}
              state={entry.diskState}
              locked={entry.processingLocked ?? false}
              hasOriginal={entry.hasOriginal}
              actions={actions}
            />
          );
        }
        if (entry.kind === "file" && entry.file) {
          return (
            <FileRow
              key={`file-${entry.file.id}`}
              selectionOnly={Boolean(picker)}
              disabledReason={picker?.disabledReason(entry)}
              folderPicker={picker?.foldersOnly}
              file={entry.file}
              date={libraryFileDate(entry.file, currentTab)}
              parentPath={entry.parentPath}
              processingState={entry.diskState}
              locked={entry.processingLocked ?? false}
              isSelected={selectedFileIds.has(entry.file.id)}
              isInWorkspace={
                activeWorkspaceFileIds?.has(entry.file.id) ?? false
              }
              selectionColumn={selectionColumn}
              touchSelection={touchSelection}
              downloadAvailable={Boolean(onDownloadFile)}
              renameAvailable={Boolean(onRenameFile)}
              duplicateAvailable={Boolean(onDuplicateFile)}
              saveToServerAvailable={Boolean(onSaveToServer)}
              versionHistoryAvailable={Boolean(onVersionHistory)}
              saveToServerDisabledReason={saveToServerDisabledReason}
              badges={policyBadges.get(entry.file.id) ?? NO_BADGES}
              actions={actions}
            />
          );
        }
        return null;
      })}
      {padBottom > 0 && (
        <div
          aria-hidden="true"
          className="files-page-virtual-pad"
          style={{ height: padBottom }}
        />
      )}
    </div>
  );
}

const FolderRow = React.memo(function FolderRow({
  selectionOnly,
  selectionColumn,
  folder,
  fileCount,
  parentPath,
  serverReachable,
  processingBlock,
  actions,
}: FolderItemProps) {
  const { t } = useTranslation();
  const onOpen = () => actions.openFolder(folder.id);

  const kind = folderKind(folder);
  const folderKindLabel =
    kind === "virtual"
      ? t("filesPage.folderKind.virtual", "Browser folder")
      : kind === "local"
        ? t("filesPage.folderKind.local", "Local folder")
        : t("filesPage.folder", "Folder");
  const {
    stateFor: processingStateFor,
    enable: enableProcessing,
    disable: disableProcessing,
    remove: removeProcessingFolder,
    sweep: sweepProcessing,
    listFiles: listProcessingFiles,
  } = useProcessingFolders();
  const processing = processingStateFor(folder);

  const resumeProcessing = (label: string) =>
    Promise.resolve(enableProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const stopProcessing = (label: string) =>
    Promise.resolve(disableProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const runProcessing = (label: string) =>
    Promise.resolve(sweepProcessing(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const removeProcessing = (label: string) =>
    Promise.resolve(removeProcessingFolder(folder)).catch((err) =>
      actions.reportError(err, label),
    );
  const editsDisabled = kind === "server" && !serverReachable;
  const editsHidden = kind === "local";
  const offlineHint = t(
    "filesPage.offlineNoFolderEdits",
    "Offline - folder changes are disabled.",
  );
  const kebabRef = useRef<HTMLButtonElement>(null);
  const { handlers: dropHandlers, isOver: isDropTarget } = useDropTarget({
    dragType: FILES_PAGE_DRAG_TYPE,
    onDrop: (e) => {
      const payload = parseFilesPageDragPayload(e.dataTransfer);
      if (!payload) return;
      if (payload.kind === "files") {
        actions.dropFilesOnFolder(payload.fileIds, folder.id);
      } else if (payload.kind === "folder") {
        actions.dropFolderOnFolder(payload.folderId, folder.id);
      }
    },
  });

  return (
    <div
      role="row"
      tabIndex={0}
      draggable={!selectionOnly}
      onDragStart={(e) => {
        e.dataTransfer.setData(
          FILES_PAGE_DRAG_TYPE,
          serialiseFilesPageDragPayload({
            kind: "folder",
            folderId: folder.id,
          }),
        );
        e.dataTransfer.effectAllowed = "move";
      }}
      {...(selectionOnly ? {} : dropHandlers)}
      onClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        kebabRef.current?.click();
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
      className={`files-page-list-row${isDropTarget ? " is-drop-target" : ""} ${privateContentClassName}`}
    >
      {selectionColumn && <span aria-hidden="true" />}

      <span
        role="gridcell"
        style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
      >
        <FolderThumbnail
          color={folder.color}
          size="row"
          iconGlyph={findFolderIcon(folder.icon)?.glyph}
        />
        <span
          style={{
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
            {folder.name}
          </span>
          {parentPath && (
            <span
              className="files-page-card-path"
              style={{ marginTop: 0 }}
              title={parentPath}
            >
              {t("filesPage.inPath", "in {{path}}", { path: parentPath })}
            </span>
          )}
          <span className="files-page-list-meta">
            {processing ? (
              <span className="files-page-processing-tag">
                {processing.enabled
                  ? t("filesPage.processing.active", "Processing folder")
                  : t("filesPage.processing.paused", "Processing paused")}
              </span>
            ) : (
              [
                folderKindLabel,
                fileCount
                  ? t("filesPage.folderItems", "{{count}} items", {
                      count: fileCount,
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            )}
          </span>
        </span>
        <FolderOriginBadge folder={folder} />
      </span>
      <span role="gridcell" className="files-page-col-type">
        {processing ? (
          <span className="files-page-processing-tag">
            {processing.enabled
              ? t("filesPage.processing.active", "Processing folder")
              : t("filesPage.processing.paused", "Processing paused")}
          </span>
        ) : (
          folderKindLabel
        )}
      </span>
      <span role="gridcell" className="files-page-col-size">
        {fileCount === 0
          ? "-"
          : t("filesPage.folderItems", "{{count}} items", { count: fileCount })}
      </span>
      <span role="gridcell" className="files-page-col-date">
        {getFileDate({ lastModified: folder.updatedAt })}
      </span>
      {!selectionOnly && (
        <span role="gridcell" className="files-page-list-status">
          {processing && (
            <ProcessingFolderStats
              recordId={processing.id}
              listFiles={listProcessingFiles}
              variant="row"
            />
          )}
        </span>
      )}
      <span role="gridcell" onClick={(e) => e.stopPropagation()}>
        {!selectionOnly && (
          <FolderMenu
            folder={folder}
            processing={processing}
            continuous={kind === "virtual"}
            isMount={editsHidden}
            canUnmount={folder.parentFolderId === null}
            editsDisabled={editsDisabled}
            editsDisabledHint={offlineHint}
            processingBlock={processingBlock}
            variant="kebab"
            triggerRef={kebabRef}
            onOpen={onOpen}
            onStartProcessing={() => actions.startProcessing(folder)}
            onRunProcessing={() => void runProcessing("process folder now")}
            onStopProcessing={() =>
              void stopProcessing("pause processing folder")
            }
            onResumeProcessing={() =>
              void resumeProcessing("resume processing")
            }
            onRemoveProcessing={() =>
              void removeProcessing("remove processing folder")
            }
            onEditProcessing={() => actions.startProcessing(folder)}
            onRevertAll={
              kind === "local"
                ? () => actions.requestRevertAll(folder)
                : undefined
            }
            onRename={() => actions.renameFolder(folder)}
            onChangeAppearance={(appearance) =>
              actions.changeFolderAppearance(folder.id, appearance)
            }
            onDelete={() => actions.deleteFolder(folder)}
          />
        )}
      </span>
    </div>
  );
});

interface FileRowProps {
  date: number;
  folderPicker?: boolean;
  selectionOnly?: boolean;
  disabledReason?: string;
  file: StirlingFileStub;
  isSelected: boolean;
  isInWorkspace: boolean;
  parentPath?: string;

  selectionColumn: boolean;
  touchSelection: boolean;

  downloadAvailable: boolean;
  renameAvailable: boolean;
  duplicateAvailable: boolean;

  saveToServerAvailable: boolean;

  versionHistoryAvailable: boolean;

  saveToServerDisabledReason?: string | null;
  badges: FileItemPolicyRef[];
  processingState?: DiskFileState;
  /** The folder still owes this file a run; see FilesPageEntry.processingLocked. */
  locked?: boolean;
  actions: FileGridActions;
}

const FileRow = React.memo(function FileRow({
  date,
  folderPicker,
  selectionOnly,
  disabledReason,
  file,
  isSelected,
  isInWorkspace,
  parentPath,
  selectionColumn,
  touchSelection,
  downloadAvailable,
  renameAvailable,
  duplicateAvailable,
  saveToServerAvailable,
  versionHistoryAvailable,
  saveToServerDisabledReason,
  badges,
  processingState,
  locked = false,
  actions,
}: FileRowProps) {
  const { t } = useTranslation();
  const lockedHint = useLockedHint(processingState);
  const kebabRef = useRef<HTMLButtonElement>(null);
  const fileSize = useMemo(() => formatFileSize(file.size), [file.size]);
  const fileDate = useMemo(() => getFileDate({ lastModified: date }), [date]);
  const ext = detectFileExtension(file.name).toUpperCase();
  const resolvedThumbnail = useLazyThumbnail(
    file.id,
    file.size,
    file.thumbnailUrl,
    file.processedFile?.isEncrypted,
  );
  const compactDate = useMemo(() => formatCompactDate(date), [date]);
  const longPress = useLongPress(() => {
    if (!disabledReason) actions.toggleFile(file.id);
  }, touchSelection);
  const onClick = (e: React.MouseEvent) => {
    if (longPress.consumeGesture() || disabledReason) return;
    actions.activateFile(file, !locked, e.shiftKey, e.metaKey || e.ctrlKey);
  };
  const onOpen = () => {
    if (!locked && !disabledReason) actions.openFile(file);
  };
  return (
    <div
      role="row"
      aria-selected={isSelected}
      tabIndex={0}
      draggable={!selectionOnly}
      aria-disabled={Boolean(disabledReason)}
      onDragStart={(e) => {
        e.dataTransfer.setData(
          FILES_PAGE_DRAG_TYPE,
          actions.fileDragPayload(file.id),
        );
        e.dataTransfer.effectAllowed = "move";
      }}
      {...longPress.handlers}
      onClick={onClick}
      onDoubleClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        if (longPress.consumeGesture()) return;
        if (!isSelected) onClick(e);
        kebabRef.current?.click();
      }}
      onKeyDown={(e) => {
        if (e.key === " " && selectionOnly) {
          e.preventDefault();
          if (!disabledReason) actions.selectFile(file.id, e.shiftKey, true);
        }
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
      className={`files-page-list-row${isSelected ? " is-selected" : ""}${isInWorkspace ? " is-in-workspace" : ""}${locked ? " is-locked" : ""} ${privateContentClassName}`}
      title={disabledReason ?? (locked ? lockedHint : undefined)}
    >
      {selectionColumn &&
        (folderPicker ? (
          <span aria-hidden="true" />
        ) : (
          <span role="gridcell">
            <Checkbox
              disabled={Boolean(disabledReason)}
              checked={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                actions.selectFile(file.id, false, true);
              }}
              onChange={() => {
                /* handled by onClick */
              }}
              aria-label={t("filesPage.selectFile", "Select file {{name}}", {
                name: file.name,
              })}
            />
          </span>
        ))}
      <span
        role="gridcell"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          minWidth: 0,
        }}
      >
        {/* Reserve thumbnail width so names do not shift when images load. */}
        <span className="files-page-list-thumb">
          {resolvedThumbnail ? (
            <img
              src={resolvedThumbnail}
              alt=""
              // draggable={false} so row's onDragStart fires, not native image drag.
              draggable={false}
            />
          ) : (
            <Icon name="file-pdf" size={20} />
          )}
        </span>
        <span
          style={{
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {file.name}
          </span>
          {parentPath && (
            <span
              className="files-page-card-path"
              style={{ marginTop: 0 }}
              title={parentPath}
            >
              {t("filesPage.inPath", "in {{path}}", { path: parentPath })}
            </span>
          )}
          <span className="files-page-list-meta">
            {[ext || t("filesPage.file", "File"), fileSize, compactDate].join(
              " · ",
            )}
          </span>
        </span>
        <FileOriginBadge
          origin={getFileOrigin(file)}
          onDisk={Boolean(file.localFilePath)}
          fromOneDrive={Boolean(file.cloudOrigin)}
          compact
        />
        <DiskLinkBadge file={file} compact />
        <PolicyBadgeRow policies={badges} />
        {isInWorkspace && (
          <span className="files-page-row-open-pill">
            <span className="files-page-card-open-dot" />
            {t("filesPage.inWorkspace", "Open")}
          </span>
        )}
      </span>
      <span role="gridcell" className="files-page-col-type">
        {ext || t("filesPage.file", "File")}
      </span>
      <span role="gridcell" className="files-page-col-size">
        {fileSize}
      </span>
      <span role="gridcell" className="files-page-col-date">
        {fileDate}
      </span>
      {!selectionOnly && (
        <span role="gridcell" className="files-page-list-status">
          <FileStateBadge
            state={processingState}
            onRetry={() => actions.retryFile(file.name)}
          />
        </span>
      )}
      <span role="gridcell">
        {!folderPicker && (
          <FileActionsMenu
            selectionOnly={selectionOnly}
            file={file}
            triggerRef={kebabRef}
            locked={locked}
            downloadAvailable={downloadAvailable}
            renameAvailable={renameAvailable}
            duplicateAvailable={duplicateAvailable}
            saveToServerAvailable={saveToServerAvailable}
            versionHistoryAvailable={versionHistoryAvailable}
            saveToServerDisabledReason={saveToServerDisabledReason}
            actions={actions}
          />
        )}
      </span>
    </div>
  );
});

export { ROOT_FOLDER_ID };

const DiskFileCard = React.memo(function DiskFileCard({
  selectionOnly,
  isSelected,
  disabledReason,
  entry,
  state,
  locked: processingLocked = false,
  hasOriginal,
  actions,
}: {
  selectionOnly?: boolean;
  isSelected?: boolean;
  disabledReason?: string;
  entry: DiskFileEntry;
  state?: DiskFileState;
  /** The folder still owes this file a run; see FilesPageEntry.processingLocked. */
  locked?: boolean;
  hasOriginal?: boolean;
  actions: FileGridActions;
}) {
  const locked = processingLocked || Boolean(disabledReason);
  const onOpen = () => {
    if (!locked) actions.openDiskFile(entry);
  };
  const { t } = useTranslation();
  const lockedHint = useLockedHint(state);
  const thumbnail = useDiskThumbnail(entry);
  const extension = detectFileExtension(entry.name).toUpperCase();
  const isPdf = extension === "PDF";
  return (
    <div
      className={`files-page-card${locked ? " is-locked" : ""}${isSelected ? " is-selected" : ""} ${privateContentClassName}`}
      role="listitem"
      tabIndex={0}
      aria-label={
        isSelected
          ? t("filesPage.selectedFile", "{{name}}, selected", {
              name: entry.name,
            })
          : entry.name
      }
      aria-disabled={locked}
      onClick={(event) => {
        if (selectionOnly && !locked)
          actions.selectDiskFile(entry, event.shiftKey);
      }}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === " " && selectionOnly) {
          e.preventDefault();
          if (!locked) actions.selectDiskFile(entry, e.shiftKey);
        }
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
      title={disabledReason ?? (processingLocked ? lockedHint : entry.path)}
    >
      {selectionOnly && (
        <div className="files-page-card-selector">
          <Checkbox
            checked={Boolean(isSelected)}
            disabled={locked}
            onClick={(event) => {
              event.stopPropagation();
              actions.selectDiskFile(entry, event.shiftKey);
            }}
            onChange={() => {}}
            aria-label={t("filesPage.selectFile", "Select file {{name}}", {
              name: entry.name,
            })}
          />
        </div>
      )}
      <div className="files-page-card-thumb">
        {thumbnail ? (
          <img src={thumbnail} alt="" draggable={false} />
        ) : (
          <div className="files-page-card-thumb-fallback">
            {isPdf ? (
              <Icon name="file-pdf" size={"2rem"} />
            ) : (
              <Icon name="file" size={"2rem"} />
            )}
            <span>{extension || t("filesPage.file", "File")}</span>
          </div>
        )}
        <div className="files-page-card-origin">
          <FileOriginBadge
            origin="local"
            onDisk
            tooltip={t(
              "filesPage.origin.diskHint",
              "A file in the mounted folder on your disk",
            )}
            compact
          />
        </div>
        <FileStateBadge
          state={state}
          onRetry={
            selectionOnly ? undefined : () => actions.retryFile(entry.name)
          }
        />
      </div>
      <div className="files-page-card-body">
        <div className="files-page-card-name" title={entry.name}>
          {entry.name}
        </div>
        <div className="files-page-card-meta">
          <span>{formatFileSize(entry.sizeBytes)}</span>
          <span>·</span>
          <span>{getFileDate({ lastModified: entry.lastModified })}</span>
        </div>
      </div>
      <div className="files-page-card-actions">
        {!selectionOnly && (
          <Menu shadow="md" position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon
                size="sm"
                onClick={(e) => e.stopPropagation()}
                aria-label={t("filesPage.fileMenu", "File actions")}
              >
                <Icon name="ellipsis-vertical" size={20} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                disabled={locked}
                leftSection={<Icon name="external-link" size={20} />}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen();
                }}
              >
                {t("filesPage.addToWorkspace", "Add to workspace")}
              </Menu.Item>
              <RevealInFileManagerMenuItem path={entry.path} />
              {hasOriginal && (
                <Menu.Item
                  leftSection={<Icon name="rotate-ccw-clock" size={20} />}
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.revertFile(entry.name);
                  }}
                >
                  {t("filesPage.processing.restore", "Restore original")}
                </Menu.Item>
              )}
            </Menu.Dropdown>
          </Menu>
        )}
      </div>
    </div>
  );
});

const DiskFileRow = React.memo(function DiskFileRow({
  selectionOnly,
  selectionColumn,
  isSelected,
  disabledReason,
  entry,
  state,
  locked: processingLocked = false,
  hasOriginal,
  actions,
}: {
  selectionOnly?: boolean;
  selectionColumn: boolean;
  isSelected?: boolean;
  disabledReason?: string;
  entry: DiskFileEntry;
  state?: DiskFileState;
  /** The folder still owes this file a run; see FilesPageEntry.processingLocked. */
  locked?: boolean;
  hasOriginal?: boolean;
  actions: FileGridActions;
}) {
  const locked = processingLocked || Boolean(disabledReason);
  const onOpen = () => {
    if (!locked) actions.openDiskFile(entry);
  };
  const { t } = useTranslation();
  const lockedHint = useLockedHint(state);
  const thumbnail = useDiskThumbnail(entry);
  const ext = detectFileExtension(entry.name).toUpperCase();
  return (
    <div
      role="row"
      tabIndex={0}
      aria-selected={isSelected}
      aria-disabled={locked}
      onClick={(event) => {
        if (selectionOnly && !locked)
          actions.selectDiskFile(entry, event.shiftKey);
      }}
      className={`files-page-list-row${locked ? " is-locked" : ""}${isSelected ? " is-selected" : ""} ${privateContentClassName}`}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === " " && selectionOnly) {
          e.preventDefault();
          if (!locked) actions.selectDiskFile(entry, e.shiftKey);
        }
        if (e.target === e.currentTarget && e.key === "Enter") onOpen();
      }}
      title={disabledReason ?? (processingLocked ? lockedHint : entry.path)}
    >
      {selectionColumn && (
        <span role="gridcell">
          {selectionOnly && (
            <Checkbox
              checked={Boolean(isSelected)}
              disabled={locked}
              onClick={(event) => {
                event.stopPropagation();
                actions.selectDiskFile(entry, event.shiftKey);
              }}
              onChange={() => {}}
              aria-label={t("filesPage.selectFile", "Select file {{name}}", {
                name: entry.name,
              })}
            />
          )}
        </span>
      )}
      <span
        role="gridcell"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          minWidth: 0,
        }}
      >
        <span className="files-page-list-thumb">
          {thumbnail ? (
            <img src={thumbnail} alt="" draggable={false} />
          ) : ext === "PDF" ? (
            <Icon name="file-pdf" size={20} />
          ) : (
            <Icon name="file" size={20} />
          )}
        </span>
        <span
          style={{
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            overflow: "hidden",
          }}
        >
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={entry.name}
          >
            {entry.name}
          </span>
          <span className="files-page-list-meta">
            {[
              ext || t("filesPage.file", "File"),
              formatFileSize(entry.sizeBytes),
              formatCompactDate(entry.lastModified),
            ].join(" · ")}
          </span>
        </span>
        <FileOriginBadge
          origin="local"
          onDisk
          tooltip={t(
            "filesPage.origin.diskHint",
            "A file in the mounted folder on your disk",
          )}
          compact
        />
      </span>
      <span role="gridcell" className="files-page-col-type">
        {ext || t("filesPage.file", "File")}
      </span>
      <span role="gridcell" className="files-page-col-size">
        {formatFileSize(entry.sizeBytes)}
      </span>
      <span role="gridcell" className="files-page-col-date">
        {getFileDate({ lastModified: entry.lastModified })}
      </span>
      {!selectionOnly && (
        <span role="gridcell" className="files-page-list-status">
          <FileStateBadge
            state={state}
            onRetry={() => actions.retryFile(entry.name)}
          />
        </span>
      )}
      <span role="gridcell">
        {!selectionOnly && (
          <Menu shadow="md" position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon
                variant="tertiary"
                size="sm"
                onClick={(e) => e.stopPropagation()}
                aria-label={t("filesPage.fileMenu", "File actions")}
              >
                <Icon name="ellipsis-vertical" size={20} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                disabled={locked}
                leftSection={<Icon name="external-link" size={20} />}
                onClick={onOpen}
              >
                {t("filesPage.addToWorkspace", "Add to workspace")}
              </Menu.Item>
              <RevealInFileManagerMenuItem path={entry.path} />
              {hasOriginal && (
                <Menu.Item
                  leftSection={<Icon name="rotate-ccw-clock" size={20} />}
                  onClick={() => actions.revertFile(entry.name)}
                >
                  {t("filesPage.processing.restore", "Restore original")}
                </Menu.Item>
              )}
            </Menu.Dropdown>
          </Menu>
        )}
      </span>
    </div>
  );
});
