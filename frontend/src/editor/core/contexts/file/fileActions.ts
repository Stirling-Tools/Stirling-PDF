/**
 * File actions - Unified file operations with single addFiles helper
 */

import {
  bindPdfAccess,
  getPdfAccess,
  pdfAccessLifetime,
} from "@editor/services/pdfAccessService";
import {
  StirlingFileStub,
  FileContextAction,
  FileContextState,
  createNewStirlingFileStub,
  createFileId,
  createQuickKey,
  createStirlingFile,
  ProcessedFileMetadata,
} from "@editor/types/fileContext";
import { FileId, ToolOperation } from "@editor/types/file";
import { generateThumbnailPairWithMetadata } from "@editor/utils/thumbnailUtils";
import { LARGE_PDF_PARSE_LIMIT } from "@editor/utils/pdfParseLimit";
import {
  beginDamageCheck,
  settleDamageCheck,
} from "@editor/services/pendingDamageChecks";
import { FileLifecycleManager } from "@editor/contexts/file/lifecycle";
import { buildQuickKeySet } from "@editor/contexts/file/fileSelectors";
import { StirlingFile } from "@editor/types/fileContext";
import { fileStorage } from "@editor/services/fileStorage";
import { zipFileService } from "@editor/services/zipFileService";
import { FileAnalyzer } from "@editor/services/fileAnalyzer";
import { trackPdfUploaded } from "@editor/services/analytics";
import { cloudOriginOf } from "@editor/services/cloudOrigin";
import {
  flattenAcrobatSignPortfolio,
  hasCollectionMarker,
} from "@editor/utils/portfolioMembers";
import {
  reportBulkAddProgress,
  clearBulkAddProgress,
} from "@editor/services/bulkAddProgress";
import {
  type ReconcilePort,
  reconcileBeforeOpen,
  reconcileOpenFiles,
  sourceLinkForNewFile,
} from "@editor/contexts/file/storedFileReconciler";
const DEBUG = process.env.NODE_ENV === "development";
/** How long a file may sit unhydrated before the console says so. Reporting only:
 *  the read is never abandoned, because large files legitimately take time. */
const STALLED_LOAD_MS = 8000;
const HYDRATION_CONCURRENCY = 2;
let activeHydrations = 0;
const hydrationQueue: Array<() => Promise<void>> = [];

const scheduleMetadataHydration = (task: () => Promise<void>): void => {
  hydrationQueue.push(task);
  // Defer start to next tick to ensure initial ADD_FILES dispatch completes
  Promise.resolve().then(drainHydrationQueue);
};

const drainHydrationQueue = (): void => {
  if (activeHydrations >= HYDRATION_CONCURRENCY) {
    return;
  }
  const nextTask = hydrationQueue.shift();
  if (!nextTask) return;

  activeHydrations++;
  nextTask()
    .catch((error) => {
      console.error("[Hydration] Task failed with error:", error);
    })
    .finally(() => {
      activeHydrations--;
      drainHydrationQueue();
    });
};

/**
 * Simple mutex to prevent race conditions in addFiles
 */
class SimpleMutex {
  private locked = false;
  private queue: Array<() => void> = [];

  async lock(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.locked = true;
        resolve();
      });
    });
  }

  unlock(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    } else {
      this.locked = false;
    }
  }
}

// Global mutex for addFiles operations
const addFilesMutex = new SimpleMutex();
const libraryLoads = new Map<
  FileId,
  { promise: Promise<StirlingFile | undefined>; quickKey?: string }
>();

/**
 * Helper to create ProcessedFile metadata structure
 */
export function createProcessedFile(
  pageCount: number,
  thumbnail?: string,
  pageRotations?: number[],
  pageDimensions?: Array<{ width: number; height: number }>,
): ProcessedFileMetadata {
  return {
    totalPages: pageCount,
    pages: Array.from({ length: pageCount }, (_, index) => ({
      pageNumber: index + 1,
      thumbnail: index === 0 ? thumbnail : undefined, // Only first page gets thumbnail initially
      rotation: pageRotations?.[index] ?? 0,
      splitBefore: false,
      width: pageDimensions?.[index]?.width,
      height: pageDimensions?.[index]?.height,
    })),
    thumbnailUrl: thumbnail,
    lastProcessed: Date.now(),
  };
}

/**
 * Generate fresh ProcessedFileMetadata for a file
 * Used when tools process files to ensure metadata matches actual file content
 */
export async function generateProcessedFileMetadata(
  file: File,
): Promise<ProcessedFileMetadata | undefined> {
  // Only generate metadata for PDF files
  if (!file.type.startsWith("application/pdf")) {
    return undefined;
  }

  try {
    // One parse produces both variants: unrotated thumbnails for PageEditor
    // (rotation applied via CSS) and the rotated one for file manager display.
    const { unrotated: unrotatedResult, rotated: rotatedResult } =
      await generateThumbnailPairWithMetadata(file);

    if (unrotatedResult.isDamaged) {
      return { pages: [], totalPages: 0, isDamaged: true };
    }

    // Large PDF whose linearized-prefix attempt failed: report "no metadata"
    // (the tolerated failure shape) rather than a bogus zero-page document.
    if (
      !unrotatedResult.thumbnail &&
      unrotatedResult.pageCount === 0 &&
      !unrotatedResult.isEncrypted
    ) {
      return undefined;
    }

    const processedFile = createProcessedFile(
      unrotatedResult.pageCount,
      unrotatedResult.thumbnail, // Page thumbnails (unrotated)
      unrotatedResult.pageRotations,
      unrotatedResult.pageDimensions,
    );

    // Use rotated thumbnail for file manager
    processedFile.thumbnailUrl = rotatedResult.thumbnail;

    processedFile.isEncrypted = Boolean(
      getPdfAccess(file)?.encrypted ||
      unrotatedResult.isEncrypted ||
      rotatedResult.isEncrypted,
    );
    // Explicit, so hydration's merge over the previous metadata clears it after a repair.
    processedFile.isDamaged = false;

    return processedFile;
  } catch (error) {
    if (DEBUG)
      console.warn(
        `📄 Failed to generate processedFileMetadata for ${file.name}:`,
        error,
      );
  }

  return undefined;
}

/**
 * Create a child StirlingFileStub from a parent stub with proper history management.
 * Used when a tool processes an existing file to create a new version with incremented history.
 *
 * @param parentStub - The parent StirlingFileStub to create a child from
 * @param operation - Tool operation information (toolName, timestamp)
 * @param resultingFile - The processed File object
 * @param thumbnail - Optional thumbnail for the child
 * @param processedFileMetadata - Optional fresh metadata for the processed file
 * @returns New child StirlingFileStub with proper version history
 */
export function createChildStub(
  parentStub: StirlingFileStub,
  operation: ToolOperation,
  resultingFile: File,
  thumbnail?: string,
  processedFileMetadata?: ProcessedFileMetadata,
): StirlingFileStub {
  const newFileId = createFileId();

  // Build new tool history by appending to parent's history
  const parentToolHistory = parentStub.toolHistory || [];
  const newToolHistory = [...parentToolHistory, operation];

  // Calculate new version number
  const newVersionNumber = (parentStub.versionNumber || 1) + 1;

  // Determine original file ID (root of the version chain)
  const originalFileId = parentStub.originalFileId || parentStub.id;

  // Copy parent metadata but exclude processedFile to prevent stale data
  const { processedFile: _processedFile, ...parentMetadata } = parentStub;

  const childStub = {
    // Copy parent metadata (excluding processedFile)
    ...parentMetadata,

    // Update identity and version info
    id: newFileId,
    versionNumber: newVersionNumber,
    parentFileId: parentStub.id,
    originalFileId: originalFileId,
    toolHistory: newToolHistory,
    createdAt: Date.now(),
    isLeaf: true, // New child is the current leaf node
    name: resultingFile.name,
    size: resultingFile.size,
    type: resultingFile.type,
    lastModified: resultingFile.lastModified,
    thumbnailUrl: thumbnail,

    // Set fresh processedFile metadata (no inheritance from parent)
    processedFile: processedFileMetadata,

    // A change to a file from disk is unsaved until written back. That holds
    // after the original is deleted too: the edit then exists nowhere else.
    isDirty:
      parentStub.localFilePath || parentStub.orphanedFilePath
        ? true
        : undefined,

    // Disk markers describe the parent's relationship with disk at conflict
    // time; inheriting diskConflictAt also suppresses the child's own prompt.
    diskConflictAt: undefined,
    diskReloadedAt: undefined,
  };

  if (DEBUG) {
    console.log("[createChildStub] Created child:", {
      childId: newFileId,
      parentId: parentStub.id,
      parentLocalFilePath: parentStub.localFilePath,
      childLocalFilePath: childStub.localFilePath,
      childIsDirty: childStub.isDirty,
      versionNumber: newVersionNumber,
    });
  }

  return childStub;
}

interface AddFileOptions {
  files?: File[];

  // For 'processed' files
  filesWithThumbnails?: Array<{
    file: File;
    thumbnail?: string;
    pageCount?: number;
  }>;

  // Insertion position
  insertAfterPageId?: string;

  // Auto-selection after adding
  selectFiles?: boolean;

  /** Persist to IDB without dispatching to workspace state. */
  skipWorkspaceDispatch?: boolean;

  // Auto-unzip control
  autoUnzip?: boolean;
  autoUnzipFileLimit?: number;
  skipAutoUnzip?: boolean; // When true: always unzip (except HTML). Used for file uploads. When false: respect autoUnzip/autoUnzipFileLimit preferences. Used for tool outputs.
  confirmLargeExtraction?: (
    fileCount: number,
    fileName: string,
  ) => Promise<boolean>; // Optional callback to confirm extraction of large ZIP files
  allowDuplicates?: boolean;
  skipUploadTracking?: boolean;
  /** When true, marks every added stub as derivedFromTool so the policy
   *  auto-run skips it — used for policy outputs imported via addFiles. */
  derivedFromTool?: boolean;
  /** A classification computed outside the policy system, written at stub birth and
   *  locked, so no policy can reclassify it or escalate it to the AI. */
  presetClassification?: {
    labels: string[];
    confidence: StirlingFileStub["classificationConfidence"];
  };
  /**
   * The folder every added file is born into — membership set at creation, atomically
   * with the stub, instead of a separate move that can fail after the file already
   * landed somewhere else.
   */
  folderId?: string;
  /**
   * Store the bytes and stub only: no thumbnail or page-count parse, and with
   * {@link skipWorkspaceDispatch} the File is dropped from memory once written. For a
   * bulk import nobody is looking at yet; the library draws thumbnails lazily from
   * storage (useLazyThumbnail), so nothing is lost, only deferred.
   */
  skipMetadataHydration?: boolean;
}

/**
 * Unified file addition helper - replaces addFiles
 */
export async function addFiles(
  options: AddFileOptions,
  stateRef: React.MutableRefObject<FileContextState>,
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  dispatch: React.Dispatch<FileContextAction>,
  lifecycleManager: FileLifecycleManager,
  enablePersistence: boolean = false,
): Promise<StirlingFile[]> {
  let ownsImportLock = false;

  try {
    const stirlingFileStubs: StirlingFileStub[] = [];
    const stirlingFiles: StirlingFile[] = [];
    // Hydration tasks are scheduled per-file to update thumbnails/metadata without blocking add flow

    const { files = [], allowDuplicates = false } = options;

    // ZIP pre-processing: Extract ZIP files with configurable behavior
    // - File uploads: skipAutoUnzip=true → always extract (except HTML)
    // - Tool outputs: skipAutoUnzip=false → respect user preferences
    const filesToProcess: File[] = [];
    const autoUnzip = options.autoUnzip ?? true; // Default to true
    const autoUnzipFileLimit = options.autoUnzipFileLimit ?? 4; // Default limit
    const skipAutoUnzip = options.skipAutoUnzip ?? false;
    const confirmLargeExtraction = options.confirmLargeExtraction;

    for (const file of files) {
      // Check if file is a ZIP
      if (zipFileService.isZipFile(file)) {
        try {
          if (DEBUG)
            console.log(`📄 addFiles: Detected ZIP file: ${file.name}`);

          // Check if ZIP contains HTML files - if so, keep as ZIP
          const containsHtml = await zipFileService.containsHtmlFiles(file);
          if (containsHtml) {
            if (DEBUG)
              console.log(
                `📄 addFiles: ZIP contains HTML, keeping as ZIP: ${file.name}`,
              );
            filesToProcess.push(file);
            continue;
          }

          // Apply extraction with preferences
          const extractedFiles = await zipFileService.extractWithPreferences(
            file,
            {
              autoUnzip,
              autoUnzipFileLimit,
              skipAutoUnzip,
              confirmLargeExtraction,
            },
          );

          if (extractedFiles.length === 1 && extractedFiles[0] === file) {
            // ZIP was not extracted (over limit or autoUnzip disabled)
            if (DEBUG)
              console.log(
                `📄 addFiles: ZIP not extracted (preferences): ${file.name}`,
              );
          } else {
            // ZIP was extracted
            if (DEBUG)
              console.log(
                `📄 addFiles: Extracted ${extractedFiles.length} files from ZIP: ${file.name}`,
              );
          }

          filesToProcess.push(...extractedFiles);
        } catch (error) {
          console.error(
            `📄 addFiles: Failed to process ZIP file ${file.name}:`,
            error,
          );
          // On error, keep the ZIP file as-is
          filesToProcess.push(file);
        }
      } else {
        // Not a ZIP file, add as-is
        filesToProcess.push(file);
      }
    }

    if (DEBUG)
      console.log(
        `📄 addFiles: After ZIP processing, ${filesToProcess.length} files to add`,
      );

    const importedQuickKeys = new Set<string>();

    // Collect hydrations to schedule after dispatch so updateStirlingFileStub finds files in state.
    const pendingHydrations: Array<() => Promise<void>> = [];
    // Per-chunk persistence promises (kicked off as chunks flush, awaited before
    // return). See flushChunk — we stream writes instead of one batch at the end.
    const persistPromises: Array<Promise<unknown>> = [];

    const DISPATCH_CHUNK = 5;
    let flushedStubs = 0;
    let flushedHydrations = 0;
    // Nothing in state and no hydration pending means nothing reads these bytes again.
    const releaseAfterWrite = Boolean(
      options.skipWorkspaceDispatch && options.skipMetadataHydration,
    );
    // Flushes the pending chunk and returns this chunk's persistence promises,
    // so the caller can await the writes (see the loop's yield) before the policy
    // auto-run tries to read the file back from storage.
    const flushChunk = (): Array<Promise<unknown>> => {
      const chunkWrites: Array<Promise<unknown>> = [];
      if (stirlingFileStubs.length > flushedStubs) {
        const from = flushedStubs;
        const newStubs = stirlingFileStubs.slice(from);
        flushedStubs = stirlingFileStubs.length;
        if (!options.skipWorkspaceDispatch) {
          dispatch({
            type: "ADD_FILES",
            payload: { stirlingFileStubs: newStubs },
          });
        }
        // Persist each chunk as it flushes, not one batch at the end: the policy
        // auto-run reads files from IndexedDB with no in-memory fallback.
        if (enablePersistence) {
          const newFiles = stirlingFiles.slice(from);
          for (let i = 0; i < newFiles.length; i++) {
            const sf = newFiles[i];
            const stub = newStubs[i];
            const write = fileStorage
              .storeStirlingFile(sf, stub)
              .catch((error) => {
                console.error(
                  "Failed to persist file to storage:",
                  sf.name,
                  error,
                );
              })
              .then(() => {
                if (releaseAfterWrite) filesRef.current.delete(stub.id);
              });
            chunkWrites.push(write);
            persistPromises.push(write);
          }
        }
      }
      // Hydrations only after their chunk is dispatched, so
      // updateStirlingFileStub finds the files in state.
      while (flushedHydrations < pendingHydrations.length) {
        scheduleMetadataHydration(pendingHydrations[flushedHydrations++]);
      }
      return chunkWrites;
    };

    reportBulkAddProgress(0, filesToProcess.length);
    let scannedCount = 0;

    for (const queuedFile of filesToProcess) {
      const isPdf =
        queuedFile.type === "application/pdf" ||
        /\.pdf$/i.test(queuedFile.name);
      let file = queuedFile;
      let isEncrypted = isPdf
        ? await FileAnalyzer.isPDFEncrypted(file).catch(() => true)
        : false;
      if (
        isPdf &&
        (isEncrypted || (await hasCollectionMarker(file).catch(() => false)))
      ) {
        // Acrobat Sign portfolios only carry a cover page; show the embedded
        // PDFs directly, merged in order, instead of the cover and panel.
        const flattened = await flattenAcrobatSignPortfolio(file).catch(
          () => null,
        );
        if (flattened) {
          file = flattened;
          isEncrypted = false;
        }
      }
      const quickKey = createQuickKey(file);
      // A failed library read must not discard a valid upload of the same file.
      // Wait outside the lock so other imports can still publish.
      while (true) {
        await addFilesMutex.lock();
        ownsImportLock = true;
        const pendingLoads = allowDuplicates
          ? []
          : [...libraryLoads.values()]
              .filter((pending) => pending.quickKey === quickKey)
              .map((pending) => pending.promise);
        if (pendingLoads.length === 0) break;
        addFilesMutex.unlock();
        ownsImportLock = false;
        await Promise.all(pendingLoads);
      }
      const existingQuickKeys = buildQuickKeySet(stateRef.current.files.byId);
      // Pending admission and React dispatches may not have reached state yet.
      for (const current of filesRef.current.values())
        existingQuickKeys.add(createQuickKey(current));

      // Soft deduplication: Check if file already exists by metadata
      if (
        !allowDuplicates &&
        (existingQuickKeys.has(quickKey) || importedQuickKeys.has(quickKey))
      ) {
        reportBulkAddProgress(++scannedCount, filesToProcess.length);
        addFilesMutex.unlock();
        ownsImportLock = false;
        continue;
      }

      const fileId = createFileId();
      filesRef.current.set(fileId, file);

      // Create new filestub with minimal metadata; hydrate thumbnails/processedFile asynchronously
      const fileStub = createNewStirlingFileStub(file, fileId);
      if (options.derivedFromTool) fileStub.derivedFromTool = true;
      if (options.presetClassification) {
        // Set together: a stub that is labelled but not yet locked is exactly the window
        // a policy pass could claim it in.
        fileStub.classificationLabels = options.presetClassification.labels;
        fileStub.classificationConfidence =
          options.presetClassification.confidence;
        fileStub.classificationLocked = true;
      }
      if (options.folderId) {
        fileStub.folderId = options.folderId as StirlingFileStub["folderId"];
      }

      if (isPdf) {
        fileStub.processedFile = {
          pages: [],
          isEncrypted,
          requiresOpeningPassword: getPdfAccess(file)?.requiresOpeningPassword,
        };
        bindPdfAccess(file, fileId);
      }

      Object.assign(fileStub, await sourceLinkForNewFile(file));
      const cloudOrigin = cloudOriginOf(file);
      if (cloudOrigin)
        fileStub.cloudOrigin = { ...cloudOrigin, savedFileId: fileId };

      // Store insertion position if provided
      if (options.insertAfterPageId !== undefined) {
        fileStub.insertAfterPageId = options.insertAfterPageId;
      }

      if (!allowDuplicates) {
        importedQuickKeys.add(quickKey);
      }
      stirlingFileStubs.push(fileStub);

      // Create StirlingFile directly
      const stirlingFile = createStirlingFile(file, fileId);
      stirlingFiles.push(stirlingFile);

      // Capture per-file hydration task — scheduled after batch dispatch below
      const hydrate = async () => {
        const targetFile = filesRef.current.get(fileId);
        if (!targetFile) {
          return;
        }

        let processedFileMetadata: ProcessedFileMetadata | undefined;
        let thumbnail: string | undefined;

        if (targetFile.type.startsWith("application/pdf")) {
          if (
            fileStub.processedFile?.isEncrypted &&
            !getPdfAccess(targetFile)
          ) {
            // Authentication owns the first parse; thumbnails follow verified access.
            processedFileMetadata = fileStub.processedFile;
          } else {
            processedFileMetadata =
              await generateProcessedFileMetadata(targetFile);
            thumbnail = processedFileMetadata?.thumbnailUrl;
          }
        } else {
          try {
            const { generateThumbnailForFile } =
              await import("@editor/utils/thumbnailUtils");
            thumbnail = await generateThumbnailForFile(targetFile);
          } catch (error) {
            console.warn(
              `[addFiles] Thumbnail generation failed for ${fileId}:`,
              error,
            );
          }
        }

        const updates: Partial<StirlingFileStub> = {};
        const primaryThumbnail =
          thumbnail ||
          processedFileMetadata?.thumbnailUrl ||
          processedFileMetadata?.pages?.[0]?.thumbnail;

        if (processedFileMetadata) {
          updates.processedFile = processedFileMetadata;
          updates.thumbnailUrl = primaryThumbnail;
        } else if (thumbnail) {
          updates.thumbnailUrl = primaryThumbnail;
        }

        if (primaryThumbnail && primaryThumbnail.startsWith("blob:")) {
          lifecycleManager.trackBlobUrl(primaryThumbnail);
        }

        if (Object.keys(updates).length > 0) {
          lifecycleManager.updateStirlingFileStub(fileId, updates, stateRef);
        }

        // Persist the thumbnail to IndexedDB so it's available in future sessions.
        // The file was stored before hydration ran, so it had no thumbnail yet.
        // Skip blob URLs — they're session-only and won't be valid after reload.
        if (
          primaryThumbnail &&
          enablePersistence &&
          !primaryThumbnail.startsWith("blob:")
        ) {
          try {
            await fileStorage.updateThumbnail(fileId, primaryThumbnail);
          } catch {
            // Non-critical — regenerated lazily on next hover
          }
        }
      };
      if (!options.skipMetadataHydration)
        pendingHydrations.push(trackDamageCheck(fileId, file, hydrate));

      reportBulkAddProgress(++scannedCount, filesToProcess.length);
      const chunkWrites = flushChunk();
      addFilesMutex.unlock();
      ownsImportLock = false;
      if (stirlingFileStubs.length % DISPATCH_CHUNK === 0) {
        // Yield a MACROTASK so React commits this chunk and runs its effects
        // (incl. the policy-enforcement dispatch) before the next chunk scans.
        // The per-file awaits above are only microtasks, which don't give React
        // a turn — without this, all dispatches batch and processing can't begin
        // until the whole drop is scanned. Awaiting the chunk's writes first means
        // the auto-run finds each file's bytes already committed in storage.
        await Promise.all(chunkWrites);
        await new Promise((resolve) => setTimeout(resolve));
      }
    }

    // Wait for the per-chunk writes (streamed in flushChunk) to commit, so
    // addFiles only resolves once every file is durably stored.
    if (enablePersistence && persistPromises.length > 0) {
      await Promise.all(persistPromises);
    }

    if (!options.skipUploadTracking && stirlingFiles.length > 0) {
      trackPdfUploaded(stirlingFiles);
    }

    return stirlingFiles;
  } finally {
    clearBulkAddProgress();
    // Always release mutex even if error occurs
    if (ownsImportLock) addFilesMutex.unlock();
  }
}

/**
 * Consume files helper - replace unpinned input files with output files
 * Now accepts pre-created StirlingFiles and StirlingFileStubs to preserve all metadata
 */
export async function consumeFiles(
  inputFileIds: FileId[],
  outputStirlingFiles: StirlingFile[],
  outputStirlingFileStubs: StirlingFileStub[],
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  dispatch: React.Dispatch<FileContextAction>,
  // Silent: replace the input in place (same grid slot) without auto-selecting
  // or reordering the output. Used by background enforcement (policy auto-run)
  // so a finished file updates in place instead of jumping to the top / opening.
  options?: { silent?: boolean },
): Promise<FileId[]> {
  if (DEBUG)
    console.log(
      `📄 consumeFiles: Processing ${inputFileIds.length} input files, ${outputStirlingFiles.length} output files with pre-created stubs`,
    );

  // Validate that we have matching files and stubs
  if (outputStirlingFiles.length !== outputStirlingFileStubs.length) {
    throw new Error(
      `Mismatch between output files (${outputStirlingFiles.length}) and stubs (${outputStirlingFileStubs.length})`,
    );
  }

  // Store StirlingFiles in filesRef using their existing IDs (no ID generation needed)
  for (let i = 0; i < outputStirlingFiles.length; i++) {
    const stirlingFile = outputStirlingFiles[i];
    const stub = outputStirlingFileStubs[i];

    if (stirlingFile.fileId !== stub.id) {
      console.warn(
        `📄 consumeFiles: ID mismatch between StirlingFile (${stirlingFile.fileId}) and stub (${stub.id})`,
      );
    }

    filesRef.current.set(stirlingFile.fileId, stirlingFile);

    if (DEBUG)
      console.log(
        `📄 consumeFiles: Stored StirlingFile ${stirlingFile.name} with ID ${stirlingFile.fileId}`,
      );
  }

  // Persist the durable half (mark inputs non-leaf + store output versions) via the shared
  // storage helper, so a policy run recovered after a reload versions the file identically.
  await fileStorage.persistVersionedOutputs(
    inputFileIds,
    outputStirlingFiles,
    outputStirlingFileStubs,
  );

  // Dispatch the consume action with pre-created stubs (no processing needed)
  dispatch({
    type: "CONSUME_FILES",
    payload: {
      inputFileIds,
      outputStirlingFileStubs: outputStirlingFileStubs,
      silent: options?.silent ?? false,
    },
  });

  if (DEBUG)
    console.log(
      `📄 consumeFiles: Successfully consumed files - removed ${inputFileIds.length} inputs, added ${outputStirlingFileStubs.length} outputs`,
    );
  // Return the output file IDs for undo tracking
  return outputStirlingFileStubs.map((stub) => stub.id);
}

export function withLatestCloudOrigins(
  inputs: StirlingFileStub[],
  outputs: readonly (StirlingFileStub | undefined)[],
): StirlingFileStub[] {
  return inputs.map((input) => {
    const origin = input.cloudOrigin;
    if (!origin) return input;
    const latest = outputs.find(
      (output) =>
        output?.cloudOrigin?.driveId === origin.driveId &&
        output.cloudOrigin.itemId === origin.itemId,
    )?.cloudOrigin;
    return latest ? { ...input, cloudOrigin: latest } : input;
  });
}

/**
/**
 * Undoes a previous consumeFiles operation by restoring input files and removing output files (unless pinned)
 */
export async function undoConsumeFiles(
  inputFiles: File[],
  inputStirlingFileStubs: StirlingFileStub[],
  outputFileIds: FileId[],
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  dispatch: React.Dispatch<FileContextAction>,
  indexedDB?: {
    saveFile: (
      file: File,
      fileId: FileId,
      existingThumbnail?: string,
    ) => Promise<StirlingFileStub>;
    deleteFile: (fileId: FileId) => Promise<void>;
    bumpRevision?: () => void;
  } | null,
  outputStirlingFileStubs: readonly (StirlingFileStub | undefined)[] = [],
): Promise<void> {
  if (DEBUG)
    console.log(
      `📄 undoConsumeFiles: Restoring ${inputStirlingFileStubs.length} input files, removing ${outputFileIds.length} output files`,
    );

  // Validate inputs
  if (inputFiles.length !== inputStirlingFileStubs.length) {
    throw new Error(
      `Mismatch between input files (${inputFiles.length}) and records (${inputStirlingFileStubs.length})`,
    );
  }

  // Create a backup of current filesRef state for rollback
  const backupFilesRef = new Map(filesRef.current);

  try {
    // Sync filesRef before dispatch — prevents bumpRevision re-renders from seeing stale output IDs with no File objects.
    outputFileIds.forEach((id) => filesRef.current.delete(id));
    inputFiles.forEach((file, index) => {
      const record = inputStirlingFileStubs[index];
      if (file && record && file.size > 0) {
        filesRef.current.set(record.id, file);
      }
    });

    // Mark restored files dirty if they have a local path (they now differ from disk).
    const stubsWithDirtyMarked = withLatestCloudOrigins(
      inputStirlingFileStubs,
      outputStirlingFileStubs,
    ).map((stub) => (stub.localFilePath ? { ...stub, isDirty: true } : stub));

    // Dispatch with filesRef and state.files.ids now in sync.
    dispatch({
      type: "UNDO_CONSUME_FILES",
      payload: {
        inputStirlingFileStubs: stubsWithDirtyMarked,
        outputFileIds,
      },
    });

    // IDB cleanup fire-and-forget — state is already consistent when bumpRevision fires.
    if (indexedDB) {
      outputFileIds.forEach((fileId) => {
        indexedDB.deleteFile(fileId).catch((error) => {
          console.error(
            "📄 undoConsumeFiles: Failed to delete output file from IDB:",
            fileId,
            error,
          );
          // Bump revision so the sidebar re-reads IDB and orphaned files reappear.
          indexedDB.bumpRevision?.();
        });
      });
    }

    // Restore isLeaf in IDB — modal reads IDB directly and misses files if isLeaf=false.
    // isDirty rides along: the dispatch above only reaches memory, and a restored
    // version that reads clean on the next open is reloaded from the disk copy the
    // undone operation wrote, putting the undone bytes back for good.
    await Promise.all(
      stubsWithDirtyMarked.map((stub) =>
        fileStorage
          .updateFileMetadata(stub.id, {
            isLeaf: true,
            ...(stub.isDirty ? { isDirty: true } : {}),
            ...(stub.cloudOrigin ? { cloudOrigin: stub.cloudOrigin } : {}),
          })
          .catch((error) => {
            console.warn(
              `📄 undoConsumeFiles: Failed to restore isLeaf for ${stub.id}:`,
              error,
            );
          }),
      ),
    );

    if (DEBUG)
      console.log(
        `📄 undoConsumeFiles: Successfully undone consume operation - restored ${inputStirlingFileStubs.length} inputs, removed ${outputFileIds.length} outputs`,
      );
  } catch (error) {
    // Rollback filesRef to previous state
    if (DEBUG)
      console.error(
        "📄 undoConsumeFiles: Error during undo, rolling back filesRef",
        error,
      );
    filesRef.current.clear();
    backupFilesRef.forEach((file, id) => {
      filesRef.current.set(id, file);
    });
    throw error; // Re-throw to let caller handle
  }
}

/**
 * Action factory functions
 */

/** Regenerate page metadata and thumbnails for a file whose bytes are current.
 *  Queued, because parsing several PDFs at once is what the limit bounds. */
export function hydrateMetadataFor(
  fileId: FileId,
  stirlingFile: StirlingFile,
  stateRef: React.MutableRefObject<FileContextState>,
  lifecycleManager: FileLifecycleManager,
): void {
  if (!stirlingFile.type.startsWith("application/pdf")) return;
  const lifetime = pdfAccessLifetime(stirlingFile);
  const hydrate = async () => {
    if (lifetime.aborted) return;
    const processedFileMetadata =
      await generateProcessedFileMetadata(stirlingFile);
    if (!processedFileMetadata || lifetime.aborted) return;

    const currentStub = stateRef.current.files.byId[fileId];
    const updates: Partial<StirlingFileStub> = {
      processedFile: {
        ...currentStub?.processedFile,
        ...processedFileMetadata,
      },
    };

    // Update thumbnail only if current stub doesn't have one
    if (!currentStub?.thumbnailUrl && processedFileMetadata.thumbnailUrl) {
      updates.thumbnailUrl = processedFileMetadata.thumbnailUrl;
      if (processedFileMetadata.thumbnailUrl.startsWith("blob:")) {
        lifecycleManager.trackBlobUrl(processedFileMetadata.thumbnailUrl);
      }
    }

    lifecycleManager.updateStirlingFileStub(fileId, updates, stateRef);
  };
  scheduleMetadataHydration(trackDamageCheck(fileId, stirlingFile, hydrate));
}

/**
 * Damage is detected by hydration's whole-file parse, so the check is open from scheduling until the
 * task ends however it ends. Large files only get a prefix parse, which cannot prove damage.
 */
function trackDamageCheck(
  fileId: FileId,
  file: File,
  task: () => Promise<void>,
): () => Promise<void> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf || file.size >= LARGE_PDF_PARSE_LIMIT) return task;
  beginDamageCheck(fileId);
  return () => task().finally(() => settleDamageCheck(fileId));
}

/** Hand the reconciler the workbench, so it can settle a record in place
 *  without core knowing what it settles it against. */
function reconcilePort(
  stateRef: React.MutableRefObject<FileContextState>,
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  lifecycleManager: FileLifecycleManager,
): ReconcilePort {
  return {
    getStub: (fileId) => stateRef.current.files.byId[fileId],
    listStubs: () => Object.values(stateRef.current.files.byId),
    putFile: (fileId, file) =>
      filesRef.current.set(fileId, createStirlingFile(file, fileId)),
    updateStub: (fileId, updates) =>
      lifecycleManager.updateStirlingFileStub(fileId, updates, stateRef),
    dropFile: (fileId) => lifecycleManager.removeFiles([fileId], stateRef),
    reprocessFile: (fileId) => {
      const file = filesRef.current.get(fileId);
      if (file) {
        hydrateMetadataFor(
          fileId,
          createStirlingFile(file, fileId),
          stateRef,
          lifecycleManager,
        );
      }
    },
  };
}

/** Tell the reconciler that something changed at these source locations. */
export async function reconcileOpenFilesAt(
  locations: string[],
  stateRef: React.MutableRefObject<FileContextState>,
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  lifecycleManager: FileLifecycleManager,
): Promise<void> {
  await reconcileOpenFiles(
    locations,
    reconcilePort(stateRef, filesRef, lifecycleManager),
  );
}

/**
 * Add files using existing StirlingFileStubs from storage - preserves all metadata
 * Use this when loading files that already exist in storage (FileManager, etc.)
 * StirlingFileStubs come with proper thumbnails, history, processing state
 */
export async function addStirlingFileStubs(
  stirlingFileStubs: StirlingFileStub[],
  options: {
    insertAfterPageId?: string;
    selectFiles?: boolean;
    /** Stamp lastOpenedAt so Recents surfaces the file. Off for session restore, which the user didn't ask for. */
    recordOpen?: boolean;
  } = {},
  stateRef: React.MutableRefObject<FileContextState>,
  filesRef: React.MutableRefObject<Map<FileId, File>>,
  dispatch: React.Dispatch<FileContextAction>,
  lifecycleManager: FileLifecycleManager,
): Promise<StirlingFile[]> {
  await addFilesMutex.lock();
  let ownsImportLock = true;

  try {
    // Show loading indicator while preparing files from storage
    if (stirlingFileStubs.length > 0) {
      dispatch({
        type: "SET_PROCESSING",
        payload: { isProcessing: true, progress: 0 },
      });
    }

    const loads: Promise<StirlingFile | undefined>[] = [];
    let firstFileDispatched = false;

    // Process and dispatch files one by one for progressive UI updates
    for (const stub of stirlingFileStubs) {
      const pendingLoad = libraryLoads.get(stub.id);
      if (pendingLoad) {
        loads.push(pendingLoad.promise);
        continue;
      }
      // Dedup by stable fileId. Two distinct files in history can share
      // name|size|lastModified (and therefore quickKey), so quickKey dedup
      // here would silently drop a legitimately different file.
      if (stateRef.current.files.byId[stub.id]) {
        const existing = filesRef.current.get(stub.id);
        if (existing)
          loads.push(Promise.resolve(createStirlingFile(existing, stub.id)));
        if (DEBUG)
          console.log(
            `📄 Skipping already-loaded StirlingFileStub: ${stub.name}`,
          );
        continue;
      }

      // Use the original stub (preserves thumbnails, history, metadata!)
      const record = { ...stub };

      // Store insertion position if provided
      if (options.insertAfterPageId !== undefined) {
        record.insertAfterPageId = options.insertAfterPageId;
      }

      // The library list re-reads storage once the file lands in the workbench,
      // so the stamp has to commit before the ADD_FILES dispatch below. Best
      // effort: a lost stamp only costs Recents order, never the open.
      let openStamp: Promise<unknown> = Promise.resolve();
      if (options.recordOpen !== false) {
        const lastOpenedAt = Date.now();
        record.lastOpenedAt = lastOpenedAt;
        openStamp = Promise.resolve()
          .then(() => fileStorage.updateFileMetadata(stub.id, { lastOpenedAt }))
          .catch((error) =>
            console.warn(`Failed to record open of ${stub.id}:`, error),
          );
      }

      // Clear loading indicator after first file appears
      if (!firstFileDispatched) {
        firstFileDispatched = true;
        dispatch({
          type: "SET_PROCESSING",
          payload: { isProcessing: false, progress: 0 },
        });
      }

      // Load File object and hydrate metadata in background (non-blocking)
      const fileId = stub.id;

      const scheduleMetadataFor = (stirlingFile: StirlingFile): void =>
        hydrateMetadataFor(fileId, stirlingFile, stateRef, lifecycleManager);

      // Load and publish the File, ahead of any parsing. NOT queued: whether a
      // file opens at all must not wait on other files' parses.
      const load = (async () => {
        // A storage read that never settles renders as a file that silently won't
        // open. Name it in the console rather than leaving the user guessing.
        const stall = setTimeout(
          () =>
            console.error(
              `[Hydration] ${stub.name} (${fileId}) has been loading for ${STALLED_LOAD_MS / 1000}s - the IndexedDB read has not settled`,
            ),
          STALLED_LOAD_MS,
        );
        // A record can be a cache of something outside the app, so settle it
        // BEFORE serving it, or an edit made out there stays invisible and a
        // file deleted out there still opens.
        const port = reconcilePort(stateRef, filesRef, lifecycleManager);
        const decision = await reconcileBeforeOpen(stub, port);
        if (decision.drop) {
          lifecycleManager.removeFiles([fileId], stateRef);
          clearTimeout(stall);
          return;
        }
        // Bytes the reconciler holds win over the stored copy.
        let stirlingFile = await (
          decision.file
            ? Promise.resolve(createStirlingFile(decision.file, fileId))
            : fileStorage.getStirlingFile(fileId)
        ).finally(() => clearTimeout(stall));
        if (!stirlingFile) {
          // A row with no bytes renders empty and its clicks look dead, so take it
          // back out. Storage keeps the record; fileStorage has said why.
          console.error(
            `[Hydration] No readable data for ${stub.name} (${fileId}); removing it from the workbench`,
          );
          lifecycleManager.removeFiles([fileId], stateRef);
          return;
        }
        if (
          stirlingFile.type === "application/pdf" ||
          /\.pdf$/i.test(stirlingFile.name)
        ) {
          const isEncrypted =
            record.processedFile?.isEncrypted ??
            (await FileAnalyzer.isPDFEncrypted(stirlingFile).catch(
              () => false,
            ));
          if (
            isEncrypted ||
            (await hasCollectionMarker(stirlingFile).catch(() => false))
          ) {
            const flattened = await flattenAcrobatSignPortfolio(
              stirlingFile,
            ).catch(() => null);
            if (flattened) {
              stirlingFile = createStirlingFile(flattened, fileId);
              record.processedFile = { pages: [], isEncrypted: false };
            }
          }
        }

        filesRef.current.set(fileId, stirlingFile);
        bindPdfAccess(stirlingFile, fileId);
        Object.assign(record, decision.updates);
        if (
          (stirlingFile.type === "application/pdf" ||
            /\.pdf$/i.test(stirlingFile.name)) &&
          (decision.contentReplaced ||
            record.processedFile?.isEncrypted === undefined)
        ) {
          record.processedFile = {
            pages: [],
            isEncrypted: await FileAnalyzer.isPDFEncrypted(stirlingFile),
          };
        }
        await openStamp;
        if (filesRef.current.get(fileId) !== stirlingFile) return;
        bindPdfAccess(stirlingFile, fileId);
        dispatch({
          type: "ADD_FILES",
          payload: { stirlingFileStubs: [record] },
        });

        // Admission can defer the state record; source-link persistence still belongs to these loaded bytes.
        if (decision.updates && Object.keys(decision.updates).length > 0)
          lifecycleManager.updateStirlingFileStub(fileId, decision.updates);

        decision.afterPublish?.();

        const needsProcessing =
          // Bytes just changed underneath us, so whatever was cached is stale.
          decision.contentReplaced === true ||
          !stub.processedFile ||
          !stub.processedFile.pages ||
          stub.processedFile.pages.length === 0 ||
          stub.processedFile.totalPages !== stub.processedFile.pages.length;
        if (
          needsProcessing &&
          (!record.processedFile?.isEncrypted || getPdfAccess(stirlingFile))
        ) {
          scheduleMetadataFor(stirlingFile);
        }
        return stirlingFile;
      })()
        .catch((error) => {
          console.error(`[Hydration] Failed to load ${fileId}:`, error);
          return undefined;
        })
        .finally(() => {
          if (libraryLoads.get(fileId)?.promise === load)
            libraryLoads.delete(fileId);
        });
      libraryLoads.set(fileId, { promise: load, quickKey: stub.quickKey });
      loads.push(load);
    }

    addFilesMutex.unlock();
    ownsImportLock = false;
    const loadedFiles = await Promise.all(loads);
    return loadedFiles.filter(
      (file): file is StirlingFile => file !== undefined,
    );
  } finally {
    if (ownsImportLock) addFilesMutex.unlock();
  }
}

export const createFileActions = (
  dispatch: React.Dispatch<FileContextAction>,
) => ({
  setSelectedFiles: (fileIds: FileId[]) =>
    dispatch({ type: "SET_SELECTED_FILES", payload: { fileIds } }),
  setSelectedPages: (pageNumbers: number[]) =>
    dispatch({ type: "SET_SELECTED_PAGES", payload: { pageNumbers } }),
  clearSelections: () => dispatch({ type: "CLEAR_SELECTIONS" }),
  setProcessing: (isProcessing: boolean, progress = 0) =>
    dispatch({ type: "SET_PROCESSING", payload: { isProcessing, progress } }),
  setHasUnsavedChanges: (hasChanges: boolean) =>
    dispatch({ type: "SET_UNSAVED_CHANGES", payload: { hasChanges } }),
  pinFile: (fileId: FileId) =>
    dispatch({ type: "PIN_FILE", payload: { fileId } }),
  unpinFile: (fileId: FileId) =>
    dispatch({ type: "UNPIN_FILE", payload: { fileId } }),
  resetContext: () => dispatch({ type: "RESET_CONTEXT" }),
  markFileError: (fileId: FileId) =>
    dispatch({ type: "MARK_FILE_ERROR", payload: { fileId } }),
  clearFileError: (fileId: FileId) =>
    dispatch({ type: "CLEAR_FILE_ERROR", payload: { fileId } }),
  clearAllFileErrors: () => dispatch({ type: "CLEAR_ALL_FILE_ERRORS" }),
  updateStirlingFileStub: (
    fileId: FileId,
    updates: Partial<StirlingFileStub>,
  ) =>
    dispatch({ type: "UPDATE_FILE_RECORD", payload: { id: fileId, updates } }),
});
