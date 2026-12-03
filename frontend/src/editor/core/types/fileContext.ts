/**
 * Types for global file context management across views and tools
 */

import { PageOperation } from "@editor/types/pageEditor";
import { FileId, BaseFileMetadata } from "@editor/types/file";
import { generateId } from "@editor/utils/generateId";
import {
  bindPdfAccess,
  getPdfAccess,
  rememberPdfAccess,
} from "@editor/services/pdfAccessService";
import type { DiskUnavailableReason } from "@editor/services/desktopFileLink";

// Re-export FileId for convenience
export type { FileId };

/** How sure a classifier was about the labels it produced. */
export type ClassificationConfidence = "none" | "low" | "medium" | "high";

// Normalized state types
export interface ProcessedFilePage {
  thumbnail?: string;
  pageNumber?: number;
  originalPageNumber?: number;
  rotation?: number;
  splitBefore?: boolean;
  splitAfter?: boolean;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

export interface ProcessedFileMetadata {
  pages: ProcessedFilePage[];
  totalPages?: number;
  lastProcessed?: number;
  isEncrypted?: boolean;
  /** Verified opening-password requirement; absence means it has not been checked. */
  requiresOpeningPassword?: boolean;
  /** PDFium could not parse the file; Repair may recover it on the server. */
  isDamaged?: boolean;
  thumbnailUrl?: string;
  [key: string]: unknown;
}

/**
 * StirlingFileStub - Metadata record for files in the active workbench session
 *
 * Contains UI display data and processing state. Actual File objects stored
 * separately in refs for memory efficiency. Supports multi-tool workflows
 * where files persist across tool operations.
 */
/**
 * StirlingFileStub - Runtime UI metadata for files in the active workbench session
 *
 * Contains UI display data and processing state. Actual File objects stored
 * separately in refs for memory efficiency. Supports multi-tool workflows
 * where files persist across tool operations.
 */
export interface StirlingFileStub extends BaseFileMetadata {
  quickKey?: string; // Fast deduplication key: name|size|lastModified
  thumbnailUrl?: string; // Generated thumbnail blob URL for visual display
  blobUrl?: string; // File access blob URL for downloads/processing
  localFilePath?: string; // Original local filesystem path (desktop app only)
  // Size/mtime of the disk file the last time we read it. An external edit moves
  // one of them, which is how a stale stored copy is spotted without hashing.
  diskSyncedSize?: number;
  diskSyncedModifiedMs?: number;
  // Disk path whose original is deleted, kept so the badge keeps saying "not on
  // disk" long after the toast has gone.
  orphanedFilePath?: string;
  // Epoch ms of an unresolved divergence: disk moved on while we held unsaved
  // edits, so two real versions exist and the user has not picked one yet.
  diskConflictAt?: number;
  // Epoch ms of the last pickup of an external edit, so the user can tell whose
  // version is on screen instead of having to catch a toast.
  diskReloadedAt?: number;
  diskUnavailableReason?: DiskUnavailableReason;
  processedFile?: ProcessedFileMetadata; // PDF page data and processing results
  insertAfterPageId?: string; // Page ID after which this file should be inserted
  isPinned?: boolean; // Protected from tool consumption (replace/remove)
  isDirty?: boolean; // Has unsaved changes (only for files with localFilePath)
  /**
   * Cached classification label ids — the source of truth the Files sidebar
   * groups by (so it never re-reads PDF bytes); resolve to display names via the
   * label-display seam. Written when the classify policy runs (SaaS) and CARRIED
   * FORWARD onto every later version via the stub (see {@code createChildStub} +
   * the CONSUME_FILES reducer), so a second policy or a tool edit keeps the file
   * in its label groups instead of dropping to "Other". Undefined for
   * unclassified files / non-SaaS builds.
   */
  classificationLabels?: string[];
  /**
   * How sure the local heuristic was about {@link classificationLabels}: a confident verdict
   * stands, an unsure one escalates to the AI. Undefined when the labels came from the AI.
   */
  classificationConfidence?: ClassificationConfidence;
  /**
   * This file's classification is final. It was produced outside the policy system — by
   * desktop onboarding's classification demo — so no policy may reclassify it and an unsure
   * verdict must never be escalated to the AI classifier. Rides on the stub, so
   * {@code createChildStub} carries it onto every later version; a dispatch marker would
   * not, being keyed to the file id that a new version replaces.
   */
  classificationLocked?: boolean;
  /**
   * This session proved the stored bytes unreadable (WebKit losing a blob's
   * backing store). The row renders as "data lost" instead of pretending the
   * file can open; re-uploading is the only recovery.
   */
  dataUnavailable?: boolean;
  // Note: File object stored in provider ref, not in state
}

export interface FileContextNormalizedFiles {
  ids: FileId[];
  byId: Record<FileId, StirlingFileStub>;
}

export function createFileId(): FileId {
  return generateId() as FileId;
}

// Generate quick deduplication key from file metadata
export function createQuickKey(file: File): string {
  // Format: name|size|lastModified for fast duplicate detection
  return `${file.name}|${file.size}|${file.lastModified}`;
}

// Stirling PDF file with embedded UUID - replaces loose File + FileId parameter passing
export interface StirlingFile extends File {
  readonly fileId: FileId;
  readonly quickKey: string; // Fast deduplication key: name|size|lastModified
}

// Type guard to check if a File object has an embedded fileId
export function isStirlingFile(file: File | Blob): file is StirlingFile {
  const candidate = file as { fileId?: unknown; quickKey?: unknown };
  return (
    file instanceof File &&
    "fileId" in file &&
    typeof candidate.fileId === "string" &&
    "quickKey" in file &&
    typeof candidate.quickKey === "string"
  );
}

/**
 * Identity of the bytes on screen, for state that must not outlive them: form
 * widgets and values, and the viewer's document mount.
 *
 * <p>Keyed on content, not on the file: a disk reload swaps the bytes under an
 * unchanged fileId, and an id-only key leaves the previous document mounted.
 */
export function getFormFillFileId(
  file: File | Blob | null | undefined,
): string | null {
  if (!file) return null;

  if (isStirlingFile(file)) {
    return `stirling-${file.fileId}-${file.quickKey}`;
  }

  if (file instanceof File) {
    return `file-${file.name}-${file.size}-${file.lastModified}`;
  }

  // Fallback for Blobs or other objects
  return `blob-${file.size || 0}`;
}

/** A document as the viewer tracks it: which workbench record, and which bytes.
 *  The key is a {@link getFormFillFileId} value. */
export interface DocumentIdentity {
  id: FileId;
  key: string;
}

/** Whether the same record is now showing different bytes, which is what
 *  accepting a disk reload does. A different record is a file switch and a
 *  missing side is a first sighting; neither invalidates work held against the
 *  document that was on screen. */
export function documentBytesReplaced(
  previous: DocumentIdentity | null,
  current: DocumentIdentity | null,
): boolean {
  if (!previous || !current) return false;
  return previous.id === current.id && previous.key !== current.key;
}

/** Storage reads opt out of rebinding: reading a copy must not revoke access to the active bytes. */
export function createStirlingFile(
  file: File,
  id?: FileId,
  options?: { bindSessionAccess?: boolean },
): StirlingFile {
  // If the file already has Stirling metadata and we aren't trying to override it,
  // return as–is. When a new id is requested we clone the File so we can embed
  // the fresh identifier without mutating the original object.
  if (isStirlingFile(file)) {
    if (!id || file.fileId === id) {
      return file;
    }

    const access = getPdfAccess(file);
    file = new File([file], file.name, {
      type: file.type,
      lastModified: file.lastModified,
    });
    if (access) rememberPdfAccess(file, access);
  }

  const fileId = id || createFileId();
  const quickKey = createQuickKey(file);

  // Use Object.defineProperty to add properties while preserving the original File object
  // This maintains proper method binding and avoids "Illegal invocation" errors
  Object.defineProperty(file, "fileId", {
    value: fileId,
    writable: false,
    enumerable: true,
    configurable: false,
  });

  Object.defineProperty(file, "quickKey", {
    value: quickKey,
    writable: false,
    enumerable: true,
    configurable: false,
  });

  if (options?.bindSessionAccess !== false) bindPdfAccess(file, fileId);
  return file as StirlingFile;
}

// Extract FileIds from StirlingFile array
export function extractFileIds(files: StirlingFile[]): FileId[] {
  return files.map((file) => file.fileId);
}

// Extract regular File objects from StirlingFile array
export function extractFiles(files: StirlingFile[]): File[] {
  return files;
}

// Check if an object is a File or StirlingFile (replaces instanceof File checks)
export function isFileObject(obj: unknown): obj is File | StirlingFile {
  const o = obj as {
    name?: unknown;
    size?: unknown;
    type?: unknown;
    lastModified?: unknown;
    arrayBuffer?: unknown;
  };
  return (
    !!obj &&
    typeof o.name === "string" &&
    typeof o.size === "number" &&
    typeof o.type === "string" &&
    typeof o.lastModified === "number" &&
    typeof o.arrayBuffer === "function"
  );
}

export function createNewStirlingFileStub(
  file: File,
  id?: FileId,
  thumbnail?: string,
  processedFileMetadata?: ProcessedFileMetadata,
): StirlingFileStub {
  const fileId = id || createFileId();
  return {
    id: fileId,
    name: file.name,
    size: file.size,
    type: file.type,
    lastModified: file.lastModified,
    originalFileId: fileId,
    quickKey: createQuickKey(file),
    createdAt: Date.now(),
    isLeaf: true, // New files are leaf nodes by default
    versionNumber: 1, // New files start at version 1
    thumbnailUrl: thumbnail,
    processedFile: processedFileMetadata,
  };
}

export function revokeFileResources(record: StirlingFileStub): void {
  // Only revoke blob: URLs to prevent errors on other schemes
  if (record.thumbnailUrl && record.thumbnailUrl.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(record.thumbnailUrl);
    } catch (error) {
      console.warn("Failed to revoke thumbnail URL:", error);
    }
  }
  if (record.blobUrl && record.blobUrl.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(record.blobUrl);
    } catch (error) {
      console.warn("Failed to revoke blob URL:", error);
    }
  }
  // Clean up processed file thumbnails
  if (record.processedFile?.pages) {
    record.processedFile.pages.forEach((page) => {
      if (page.thumbnail && page.thumbnail.startsWith("blob:")) {
        try {
          URL.revokeObjectURL(page.thumbnail);
        } catch (error) {
          console.warn("Failed to revoke page thumbnail URL:", error);
        }
      }
    });
  }
}

export interface ViewerConfig {
  zoom: number;
  currentPage: number;
  viewMode: "single" | "continuous" | "facing";
  sidebarOpen: boolean;
}

export interface FileEditHistory {
  fileId: FileId;
  pageOperations: PageOperation[];
  lastModified: number;
}

export interface FileContextState {
  // Core file management - lightweight file IDs only
  files: {
    ids: FileId[];
    byId: Record<FileId, StirlingFileStub>;
  };

  // Pinned files - files that won't be consumed by tools
  pinnedFiles: Set<FileId>;

  // UI state - file-related UI state only
  ui: {
    selectedFileIds: FileId[];
    selectedPageNumbers: number[];
    isProcessing: boolean;
    processingProgress: number;
    hasUnsavedChanges: boolean;
    errorFileIds: FileId[]; // files that errored during processing
  };
}

// Action types for reducer pattern
export type FileContextAction =
  // File management actions
  | { type: "ADD_FILES"; payload: { stirlingFileStubs: StirlingFileStub[] } }
  | { type: "REMOVE_FILES"; payload: { fileIds: FileId[] } }
  | {
      type: "UPDATE_FILE_RECORD";
      payload: { id: FileId; updates: Partial<StirlingFileStub> };
    }
  | { type: "EVICT_STUB_THUMBNAILS"; payload: { ids: FileId[] } }
  | { type: "REORDER_FILES"; payload: { orderedFileIds: FileId[] } }

  // Pinned files actions
  | { type: "PIN_FILE"; payload: { fileId: FileId } }
  | { type: "UNPIN_FILE"; payload: { fileId: FileId } }
  | {
      type: "CONSUME_FILES";
      payload: {
        inputFileIds: FileId[];
        outputStirlingFileStubs: StirlingFileStub[];
        /** Replace inputs in place without auto-selecting/reordering the outputs
         *  (background enforcement). Defaults to false — normal tool behaviour. */
        silent?: boolean;
      };
    }
  | {
      type: "UNDO_CONSUME_FILES";
      payload: {
        inputStirlingFileStubs: StirlingFileStub[];
        outputFileIds: FileId[];
      };
    }

  // UI actions
  | { type: "SET_SELECTED_FILES"; payload: { fileIds: FileId[] } }
  | { type: "ADD_SELECTED_FILES"; payload: { fileIds: FileId[] } }
  | { type: "SET_SELECTED_PAGES"; payload: { pageNumbers: number[] } }
  | { type: "CLEAR_SELECTIONS" }
  | {
      type: "SET_PROCESSING";
      payload: { isProcessing: boolean; progress: number };
    }
  | { type: "MARK_FILE_ERROR"; payload: { fileId: FileId } }
  | { type: "CLEAR_FILE_ERROR"; payload: { fileId: FileId } }
  | { type: "CLEAR_ALL_FILE_ERRORS" }

  // Navigation guard actions (minimal for file-related unsaved changes only)
  | { type: "SET_UNSAVED_CHANGES"; payload: { hasChanges: boolean } }

  // Context management
  | { type: "RESET_CONTEXT" };

export interface FileContextActions {
  // File management - lightweight actions only
  addFiles: (
    files: File[],
    options?: {
      insertAfterPageId?: string;
      selectFiles?: boolean;
      skipUploadTracking?: boolean;
      /**
       * Produced in-app rather than uploaded, which stops the policy auto-run enforcing an upload
       * policy on it. Set by anything adding a file already through a policy or a tool.
       */
      derivedFromTool?: boolean;
    },
  ) => Promise<StirlingFile[]>;
  addFilesWithOptions: (
    files: File[],
    options?: {
      insertAfterPageId?: string;
      selectFiles?: boolean;
      autoUnzip?: boolean;
      autoUnzipFileLimit?: number;
      skipAutoUnzip?: boolean;
      confirmLargeExtraction?: (
        fileCount: number,
        fileName: string,
      ) => Promise<boolean>;
      allowDuplicates?: boolean;
      skipUploadTracking?: boolean;
    },
  ) => Promise<StirlingFile[]>;
  addStirlingFileStubs: (
    stirlingFileStubs: StirlingFileStub[],
    options?: {
      insertAfterPageId?: string;
      selectFiles?: boolean;
      recordOpen?: boolean;
    },
  ) => Promise<StirlingFile[]>;
  removeFiles: (
    fileIds: FileId[],
    deleteFromStorage?: boolean,
  ) => Promise<void>;
  updateStirlingFileStub: (
    id: FileId,
    updates: Partial<StirlingFileStub>,
  ) => void;
  /** Something changed at these source locations; settle any open record
   *  that came from one of them. */
  reconcileOpenFiles: (locations: string[]) => Promise<void>;
  reorderFiles: (orderedFileIds: FileId[]) => void;
  clearAllFiles: () => Promise<void>;
  clearAllData: () => Promise<void>;
  /** Delete unfiled files from storage and the workbench, with any ancestors no
   *  kept file needs. Rejects before closing anything if storage fails.
   *  Resolves to the ids removed. */
  clearRecentFiles: (
    fileIds: FileId[],
    spare?: ReadonlySet<string>,
  ) => Promise<FileId[]>;

  // File pinning - accepts StirlingFile for safer type checking
  pinFile: (file: StirlingFile) => void;
  unpinFile: (file: StirlingFile) => void;

  // File consumption (replace unpinned files with outputs)
  consumeFiles: (
    inputFileIds: FileId[],
    outputStirlingFiles: StirlingFile[],
    outputStirlingFileStubs: StirlingFileStub[],
    options?: { silent?: boolean },
  ) => Promise<FileId[]>;
  undoConsumeFiles: (
    inputFiles: File[],
    inputStirlingFileStubs: StirlingFileStub[],
    outputFileIds: FileId[],
  ) => Promise<void>;
  // Selection management
  setSelectedFiles: (fileIds: FileId[]) => void;
  setSelectedPages: (pageNumbers: number[]) => void;
  clearSelections: () => void;
  markFileError: (fileId: FileId) => void;
  clearFileError: (fileId: FileId) => void;
  clearAllFileErrors: () => void;

  // Processing state - simple flags only
  setProcessing: (isProcessing: boolean, progress?: number) => void;

  // File-related unsaved changes (minimal navigation guard support)
  setHasUnsavedChanges: (hasChanges: boolean) => void;

  // Context management
  resetContext: () => void;

  // Resource management
  trackBlobUrl: (url: string) => void;
  scheduleCleanup: (fileId: FileId, delay?: number) => void;
  cleanupFile: (fileId: FileId) => void;
  openEncryptedUnlockPrompt: (fileId: FileId) => void;
  /** Resolves false on cancellation or document closure; never exposes the credential. */
  requestPdfOwnerAccess: (
    fileId: FileId,
    action: string,
    preservationReason?: string,
  ) => Promise<boolean>;
  /** Creates a separate unprotected version after verifying owner access. */
  createUnprotectedCopy: (fileId: FileId) => Promise<void>;
  /** Authenticates preview bytes without adding a library record. Abort when the preview closes. */
  unlockPreviewPdf: (
    file: File,
    password: string,
    signal: AbortSignal,
  ) => Promise<void>;
}

// File selectors (separate from actions to avoid re-renders)
export interface FileContextSelectors {
  getFile: (id: FileId) => StirlingFile | undefined;
  getFiles: (ids?: FileId[]) => StirlingFile[];
  getStirlingFileStub: (id: FileId) => StirlingFileStub | undefined;
  getStirlingFileStubs: (ids?: FileId[]) => StirlingFileStub[];
  getAllFileIds: () => FileId[];
  getSelectedFiles: () => StirlingFile[];
  getSelectedStirlingFileStubs: () => StirlingFileStub[];
  getPinnedFileIds: () => FileId[];
  getPinnedFiles: () => StirlingFile[];
  getPinnedStirlingFileStubs: () => StirlingFileStub[];
  isFilePinned: (file: StirlingFile) => boolean;
  getFilesSignature: () => string;
}

export interface FileContextProviderProps {
  children: React.ReactNode;
  enableUrlSync?: boolean;
  enablePersistence?: boolean;
  maxCacheSize?: number;
}

// Split context values to minimize re-renders
export interface FileContextStateValue {
  state: FileContextState;
  selectors: FileContextSelectors;
}

export interface FileContextActionsValue {
  actions: FileContextActions;
  dispatch: (action: FileContextAction) => void;
}
