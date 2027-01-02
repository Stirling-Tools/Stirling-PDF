import { useCallback, useRef, useEffect, useContext } from "react";
import apiClient from "@editor/services/apiClient";
import {
  assertFilesNotBlocked,
  policySourceIds,
} from "@editor/services/policyFileGuard";
import { useTranslation } from "react-i18next";
import { useFileContext } from "@editor/contexts/FileContext";
import { useNavigationActions } from "@editor/contexts/NavigationContext";
import { ViewerContext } from "@editor/contexts/ViewerContext";
import { toolAcceptsFile } from "@editor/utils/toolIOCompat";
import { purview } from "@editor/services/purview";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import {
  prepareUnlockedFile,
  protectUnlockedResults,
  preflightPdfOperation,
  signedPdfEditRefused,
} from "@editor/services/pdfSessionUnlock";
import { useToolState } from "@editor/hooks/tools/shared/useToolState";
import {
  useToolApiCalls,
  type ApiCallsConfig,
} from "@editor/hooks/tools/shared/useToolApiCalls";
import { useToolResources } from "@editor/hooks/tools/shared/useToolResources";
import {
  extractErrorMessage,
  resolveToolErrorMessage,
  handle422Error,
  isSignupRequiredError,
} from "@editor/utils/toolErrorHandler";
import {
  StirlingFile,
  extractFiles,
  FileId,
  StirlingFileStub,
} from "@editor/types/fileContext";
import { FILE_EVENTS } from "@editor/services/errorUtils";
import {
  errorCodeOf,
  reportToolFailure,
  wasCancelled,
} from "@editor/services/failureReporting";
import { stashRetryPayload } from "@editor/services/notificationRetry";
import { refreshNotificationsNow } from "@editor/hooks/useNotifications";
import { useResolutionContinuation } from "@editor/hooks/tools/shared/useResolutionContinuation";
import { useNotificationsAvailable } from "@editor/components/notifications/useNotificationsAvailable";
import { zipFileService } from "@editor/services/zipFileService";
import {
  detectExtensionFromSignature,
  detectFileExtension,
  extensionToMimeType,
  getFilenameWithoutExtension,
  mimeTypeToExtension,
} from "@editor/utils/fileUtils";
import { getFilenameFromHeaders } from "@editor/utils/fileResponseUtils";
import {
  createChildStub,
  generateProcessedFileMetadata,
} from "@editor/contexts/file/fileActions";
import { createNewStirlingFileStub } from "@editor/types/fileContext";
import { ToolOperation } from "@editor/types/file";
import { ensureBackendReady } from "@editor/services/backendReadinessGuard";
import { trackEditorOperation } from "@editor/services/analytics";
import { notifyToolCompleted } from "@editor/services/toolUsageTracker";
import { useWillUseCloud } from "@editor/hooks/useWillUseCloud";
import { useCreditCheck } from "@editor/hooks/useCreditCheck";
import { useToolRunComplete } from "@editor/hooks/useToolRunComplete";
import { notifyPdfProcessingComplete } from "@editor/services/desktopNotificationService";
import {
  buildInputTracking,
  buildOutputPairs,
} from "@editor/hooks/tools/shared/toolOperationHelpers";
import {
  ToolType,
  defineSingleFileTool,
  defineMultiFileTool,
  defineCustomTool,
  ToolOperationConfig,
  ToolOperationHook,
  CustomProcessorResult,
  SingleFileToolOperationConfig,
  MultiFileToolOperationConfig,
  CustomToolOperationConfig,
  ProcessingProgress,
  ResponseHandler,
} from "@editor/hooks/tools/shared/toolOperationTypes";

export {
  ToolType,
  defineSingleFileTool,
  defineMultiFileTool,
  defineCustomTool,
};
export type {
  ToolOperationConfig,
  ToolOperationHook,
  CustomProcessorResult,
  SingleFileToolOperationConfig,
  MultiFileToolOperationConfig,
  CustomToolOperationConfig,
  ProcessingProgress,
  ResponseHandler,
};

// Re-export for backwards compatibility
export { createStandardErrorHandler } from "@editor/utils/toolErrorHandler";

/**
 * Shared hook for tool operations providing consistent error handling, progress tracking,
 * and FileContext integration. Eliminates boilerplate while maintaining flexibility.
 *
 * Supports three tool patterns, selected by the config's toolType:
 * 1. Single-file tools (ToolType.singleFile): processes files individually
 * 2. Multi-file tools (ToolType.multiFile): single API call with all files
 * 3. Complex tools (ToolType.custom): customProcessor takes full control
 *
 * @param config - Tool operation configuration
 * @returns Hook interface with state and execution methods
 */
export const useToolOperation = <TParams>(
  config: ToolOperationConfig<TParams>,
): ToolOperationHook<TParams> => {
  const { t } = useTranslation();
  const { addFiles, consumeFiles, undoConsumeFiles, selectors } =
    useFileContext();
  const { actions: navActions } = useNavigationActions();
  const viewerContext = useContext(ViewerContext);
  const setActiveFileId = viewerContext?.setActiveFileId ?? (() => {});

  // Composed hooks
  const { state, actions } = useToolState();
  const { actions: fileActions } = useFileContext();
  const { processFiles, cancelOperation: cancelApiCalls } =
    useToolApiCalls<TParams>();
  const inspectionCancellation = useRef<AbortController | null>(null);
  // Aborted by cancelOperation and by the next run, never by unmount: a tool
  // that unmounts mid-run still applies its results, as it always has.
  const runCancellation = useRef<AbortController | null>(null);
  const {
    generateThumbnails,
    createDownloadInfo,
    cleanupBlobUrls,
    extractZipFiles,
  } = useToolResources();

  // Determine endpoint for cloud usage check and credit routing.
  // For function endpoints, use defaultParameters to get a representative static value.
  const endpointString = config.endpoint
    ? typeof config.endpoint === "function"
      ? config.defaultParameters
        ? (config.endpoint(config.defaultParameters) ?? undefined)
        : undefined
      : config.endpoint
    : undefined;

  const { checkCredits } = useCreditCheck(config.operationType, endpointString);
  const willUseCloud = useWillUseCloud(endpointString);
  const continueResolutions = useResolutionContinuation();
  const notificationsAvailable = useNotificationsAvailable();
  const onToolRunComplete = useToolRunComplete();

  // Track last operation for undo functionality
  const lastOperationRef = useRef<{
    inputFiles: File[];
    inputStirlingFileStubs: StirlingFileStub[];
    outputFileIds: FileId[];
  } | null>(null);

  /**
   * Record a failure and keep what a retry needs. Shared with the batch's per-input failures:
   * one bad file in twenty is still a failure the user has to be told about.
   */
  const reportFailure = useCallback(
    (
      error: unknown,
      fileIds: FileId[],
      runtimeEndpoint: string | undefined,
      params: TParams,
    ) => {
      if (fileIds.length === 0 || wasCancelled(error)) return;

      void reportToolFailure({
        operation: config.operationType,
        error,
        fileIds,
      }).then(refreshNotificationsNow);

      // Skipped where nothing could use it: a custom processor's request cannot be replayed
      // generically, an all-or-nothing batch gives each file its own parameters (one stash
      // would replay the first file's for all), and a build with no bell has nothing to read it.
      if (
        !runtimeEndpoint ||
        config.toolType === ToolType.custom ||
        (config.toolType === ToolType.singleFile &&
          config.allOrNothing?.(params)) ||
        !notificationsAvailable ||
        fileIds.some((id) => purview()?.isKnownRightsManagedPdf(id))
      ) {
        return;
      }
      // The request body, not TParams: buildFormData posts what toApiParams returns, and the two
      // shapes are free to disagree. A tool with no mapper stashes its UI shape and says so, so
      // the row keeps its plain retry without anything re-running those parameters unattended.
      const apiParams = config.toApiParams?.(params);
      void errorCodeOf(error).then((errorCode) =>
        stashRetryPayload({
          operation: config.operationType,
          endpoint: runtimeEndpoint,
          params: (apiParams ?? params) as Record<string, unknown>,
          paramsMapped: apiParams !== undefined,
          fileIds,
          multiFile: config.toolType === ToolType.multiFile,
          errorCode,
          recordedAt: Date.now(),
        }),
      );
    },
    [config, notificationsAvailable],
  );

  const combinesFiles =
    config.toolType !== ToolType.singleFile &&
    config.operationType !== "extractPages";

  const editsInBrowser = useCallback(
    (endpoint: string | undefined) =>
      !endpoint &&
      config.endpoint === undefined &&
      !!config.customProcessor &&
      config.operationType !== "automate",
    [config.customProcessor, config.endpoint, config.operationType],
  );

  const getCompatibleFiles = useCallback(
    (params: TParams, selectedFiles: StirlingFile[]) => {
      const endpoint =
        typeof config.endpoint === "function"
          ? config.endpoint(params)
          : config.endpoint;
      return selectedFiles.filter(
        (file) =>
          toolAcceptsFile(
            endpoint ?? undefined,
            selectors.getStirlingFileStub(file.fileId) ?? file,
          ) &&
          // A tool that combines files must refuse a protected one, not quietly leave it out.
          (combinesFiles ||
            purview()?.rightsManagedToolAccepts(
              endpoint ?? undefined,
              file.fileId,
            ) !== false) &&
          !signedPdfEditRefused(
            getPdfAccess(file),
            endpoint ?? undefined,
            editsInBrowser(endpoint ?? undefined),
          ),
      );
    },
    [combinesFiles, config.endpoint, editsInBrowser, selectors],
  );

  const eligibleFilesRef = useRef<StirlingFile[]>([]);
  const getEligibleFiles = useCallback(
    (params: TParams, selectedFiles: StirlingFile[]) => {
      const eligibleFiles = getCompatibleFiles(params, selectedFiles).filter(
        (file) => file.size > 0,
      );
      const previous = eligibleFilesRef.current;
      if (
        eligibleFiles.length === previous.length &&
        eligibleFiles.every((file, index) => file === previous[index])
      ) {
        return previous;
      }
      eligibleFilesRef.current = eligibleFiles;
      return eligibleFiles;
    },
    [getCompatibleFiles],
  );

  const executeOperation = useCallback(
    async (params: TParams, selectedFiles: StirlingFile[]): Promise<void> => {
      const policyIds = selectedFiles.flatMap((file) => {
        const stub = selectors.getStirlingFileStub(file.fileId);
        return stub ? policySourceIds(stub) : [file.fileId];
      });
      const cancellation = new AbortController();
      inspectionCancellation.current?.abort();
      inspectionCancellation.current = cancellation;
      const userCancel = new AbortController();
      runCancellation.current?.abort();
      runCancellation.current = userCancel;
      const isLatestRun = () => runCancellation.current === userCancel;
      // Called once the run's outputs exist but before they replace the inputs.
      const dropIfCancelled = () => {
        if (!userCancel.signal.aborted) return false;
        if (isLatestRun()) actions.resetResults();
        return true;
      };
      try {
        assertFilesNotBlocked(policyIds);
      } catch (error) {
        actions.setError(extractErrorMessage(error));
        return;
      }
      // Validation
      if (selectedFiles.length === 0) {
        actions.setError(t("noFileSelected", "No file loaded"));
        return;
      }

      const runtimeEndpoint: string | undefined = config.endpoint
        ? typeof config.endpoint === "function"
          ? (config.endpoint(params) ?? undefined)
          : config.endpoint
        : undefined;

      const compatibleFiles = getCompatibleFiles(params, selectedFiles);

      // Handle zero-byte inputs explicitly: mark as error and continue with others
      const zeroByteFiles = compatibleFiles.filter((file) => file.size === 0);
      if (zeroByteFiles.length > 0) {
        try {
          for (const f of zeroByteFiles) {
            fileActions.markFileError(f.fileId);
          }
        } catch (e) {
          console.log("markFileError", e);
        }
      }
      const validFiles: StirlingFile[] = compatibleFiles.filter(
        (file) => file.size > 0,
      );
      if (validFiles.length === 0) {
        actions.setError(t("noValidFiles", "No valid files to process"));
        return;
      }

      // Credit check — no-op in core builds, real check in desktop/SaaS versions.
      // Pass runtime endpoint so the check can determine if this routes locally (no credits needed).
      const creditError = await checkCredits(runtimeEndpoint);
      if (creditError !== null) {
        actions.setError(creditError);
        return;
      }

      // Backend readiness check (will skip for SaaS-routed endpoints).
      // Custom processors without an endpoint skip this — they manage their own backend calls.
      const endpointForReadyCheck =
        config.toolType !== ToolType.custom ? runtimeEndpoint : undefined;
      const backendReady = await ensureBackendReady(endpointForReadyCheck);
      if (!backendReady) {
        actions.setError(
          t(
            "backendHealth.offline",
            "Embedded backend is offline. Please try again shortly.",
          ),
        );
        return;
      }

      // Cancelled while the checks above were awaited.
      if (userCancel.signal.aborted) return;

      // Reset state
      actions.setLoading(true);
      actions.setError(null);
      actions.resetResults();
      cleanupBlobUrls();

      // Prepare files with history metadata injection (for PDFs)
      actions.setStatus("Processing files...");

      // Listen for global error file id events from HTTP interceptor during this run
      let externalErrorFileIds: string[] = [];
      const errorListener = (e: Event) => {
        const detail = (e as CustomEvent<{ fileIds?: unknown }>)?.detail;
        if (detail?.fileIds) {
          externalErrorFileIds = Array.isArray(detail.fileIds)
            ? detail.fileIds
            : [];
        }
      };
      window.addEventListener(FILE_EVENTS.markError, errorListener);

      try {
        assertFilesNotBlocked(policyIds);
        const permitted = await preflightPdfOperation(
          validFiles,
          runtimeEndpoint,
          combinesFiles,
          (file) =>
            fileActions.requestPdfOwnerAccess(
              file.fileId,
              t(`${config.operationType}.title`, config.operationType),
            ),
          cancellation.signal,
          (file) =>
            selectors.getStirlingFileStub(file.fileId)?.processedFile
              ?.isEncrypted === true,
          editsInBrowser(runtimeEndpoint),
        );
        if (!permitted) return;
        let processedFiles: File[];
        let successSourceIds: FileId[] = [];
        let unprocessedSourceIds: FileId[] = [];

        // Use original files directly (no PDF metadata injection - history stored in IndexedDB)
        const filesForAPI: File[] = [];
        for (const file of validFiles) {
          filesForAPI.push(
            config.toolType === ToolType.singleFile
              ? file
              : await prepareUnlockedFile(
                  file,
                  runtimeEndpoint,
                  cancellation.signal,
                ),
          );
        }

        switch (config.toolType) {
          case ToolType.singleFile: {
            // Individual file processing - separate API call per file
            const apiCallsConfig: ApiCallsConfig<TParams> = {
              endpoint: config.endpoint,
              endpointName: config.endpointName,
              buildFormData: config.buildFormData,
              paramsPerFile: config.paramsPerFile,
              allOrNothing: config.allOrNothing,
              filePrefix: config.filePrefix,
              responseHandler: config.responseHandler,
              preserveBackendFilename: config.preserveBackendFilename,
            };
            console.debug("[useToolOperation] Multi-file start", {
              count: filesForAPI.length,
            });
            const result = await processFiles(
              params,
              validFiles,
              apiCallsConfig,
              actions.setProgress,
              actions.setStatus,
              fileActions.markFileError,
            );
            processedFiles = result.outputFiles;
            successSourceIds = result.successSourceIds;
            unprocessedSourceIds = result.unprocessedSourceIds;
            // Reported here, not in the catch: this loop only throws when EVERY input failed,
            // so a batch that lost one file to a bad PDF reaches the success path.
            for (const failed of result.failedInputs) {
              reportFailure(
                failed.error,
                [failed.fileId],
                runtimeEndpoint,
                params,
              );
            }
            console.debug("[useToolOperation] Multi-file results", {
              outputFiles: processedFiles.length,
              successSources: result.successSourceIds.length,
              failedInputs: result.failedInputs.length,
            });
            break;
          }
          case ToolType.multiFile: {
            // Multi-file processing - single API call with all files
            actions.setStatus("Processing files...");
            const formData = config.buildFormData(params, filesForAPI);
            const endpoint =
              typeof config.endpoint === "function"
                ? config.endpoint(params)
                : config.endpoint;
            if (!endpoint) {
              throw new Error(
                "This operation has no backend endpoint and cannot be executed directly.",
              );
            }

            const response = await apiClient.post(endpoint, formData, {
              responseType: "blob",
            });

            const responseBlob: Blob = response.data;
            const contentTypeHeader = response.headers?.["content-type"];

            if (config.responseHandler) {
              processedFiles = await config.responseHandler(
                responseBlob,
                filesForAPI,
              );
            } else if (
              await zipFileService.isZipResponse(
                responseBlob,
                typeof contentTypeHeader === "string"
                  ? contentTypeHeader
                  : undefined,
              )
            ) {
              processedFiles = await extractZipFiles(responseBlob);
            } else {
              const inputName = filesForAPI[0]?.name || "document.pdf";
              const rawType =
                typeof contentTypeHeader === "string" ? contentTypeHeader : "";
              // A missing Content-Type says nothing about the content: unlike
              // the old code, do not assume "application/pdf" here. The
              // extension below is only ever "pdf" when the response proves
              // it (MIME mapping / byte signature) or the operation declares
              // a confirmed PDF-output contract.
              const outputType = rawType.split(";")[0].trim();
              const dispositionHeader =
                response.headers?.["content-disposition"];
              const disposition =
                typeof dispositionHeader === "string" ? dispositionHeader : "";
              // Prefer the backend-provided filename when present. Otherwise
              // build one from the first input name, deriving the extension
              // from the response MIME type so it always matches the actual
              // content (#8404: merged images were named
              // "merged_sample.jpeg" for PDF content, which broke downstream
              // tool selection). When the MIME type is generic (e.g.
              // "application/octet-stream" set by a proxy), sniff the
              // response signature instead of trusting the input extension:
              // the first input may be a JPEG while the output is a PDF.
              // Content that stays unidentified keeps no extension instead
              // of being labelled PDF: the "pdf" fallback applies only to
              // operations whose backend contract guarantees PDF output
              // (see config.expectedOutputExtension).
              // A missing Content-Type is equally uninformative: it says
              // nothing about the content, so the input extension must not
              // stand in for it either.
              const isGenericMimeType =
                outputType === "" ||
                outputType === "application/octet-stream" ||
                outputType === "application/binary";
              const baseName =
                getFilenameWithoutExtension(inputName, { preserveCase: true }) ||
                "document";
              // Extension identified from the response itself (MIME mapping
              // or byte signature). The File type follows the identified
              // content, not a possibly generic response header.
              const identifiedExtension =
                mimeTypeToExtension(outputType) ||
                (await detectExtensionFromSignature(responseBlob));
              let extension = identifiedExtension;
              let fileType =
                identifiedExtension !== ""
                  ? extensionToMimeType(identifiedExtension) || rawType
                  : rawType;
              if (extension === "" && !isGenericMimeType) {
                // Unmapped but specific MIME type: keep the previous
                // behaviour of falling back to the input extension.
                extension = detectFileExtension(inputName);
              }
              if (extension === "" && config.expectedOutputExtension) {
                extension = config.expectedOutputExtension;
                fileType = extensionToMimeType(extension) || rawType;
              }
              const filename =
                getFilenameFromHeaders(disposition) ||
                (extension === ""
                  ? `${config.filePrefix}${baseName}`
                  : `${config.filePrefix}${baseName}.${extension}`);
              processedFiles = [
                new File([responseBlob], filename, { type: fileType }),
              ];
            }

            if (processedFiles.length === 0) {
              throw new Error(
                "The server processed the request but returned no files.",
              );
            }

            // Assume all inputs succeeded together unless server provided an error earlier
            successSourceIds = validFiles.map((f) => f.fileId);
            break;
          }

          case ToolType.custom: {
            actions.setStatus("Processing files...");
            const result = await config.customProcessor(params, filesForAPI);

            processedFiles = result.files;
            const consumedAllInputs = result.consumedAllInputs || false;
            // filesForAPI is index-aligned with validFiles.
            const sourceIdsOf = (inputs: File[]) =>
              inputs
                .map((input) => validFiles[filesForAPI.indexOf(input)]?.fileId)
                .filter((id): id is FileId => id !== undefined);
            unprocessedSourceIds = sourceIdsOf(result.skippedInputs ?? []);

            // If consumedAllInputs flag is set, mark all inputs as successful
            // (used for operations that combine N inputs into fewer outputs)
            if (consumedAllInputs) {
              successSourceIds = validFiles.map((f) => f.fileId);
            } else if (result.succeededInputs) {
              successSourceIds = sourceIdsOf(result.succeededInputs);
            } else {
              // Try to map outputs back to inputs by filename (before extension)
              const inputBaseNames = new Map<string, FileId>();
              for (const f of validFiles) {
                const base = getFilenameWithoutExtension(f.name || "");
                inputBaseNames.set(base, f.fileId);
              }
              const mappedSuccess: FileId[] = [];
              for (const out of processedFiles) {
                const base = getFilenameWithoutExtension(out.name || "");
                const id = inputBaseNames.get(base);
                if (id) mappedSuccess.push(id);
              }
              // Fallback to naive alignment if names don't match
              if (mappedSuccess.length === 0) {
                successSourceIds = validFiles
                  .slice(0, processedFiles.length)
                  .map((f) => f.fileId);
              } else {
                successSourceIds = mappedSuccess;
              }
            }
            break;
          }
        }

        if (config.toolType !== ToolType.singleFile) {
          if (config.operationType === "extractPages") {
            if (processedFiles.length !== validFiles.length)
              throw new Error(
                "Unable to match extracted pages to their protection source.",
              );
            const protectedFiles: File[] = [];
            for (const [index, file] of processedFiles.entries()) {
              protectedFiles.push(
                ...(await protectUnlockedResults(
                  [file],
                  [validFiles[index]],
                  runtimeEndpoint,
                )),
              );
            }
            processedFiles = protectedFiles;
          } else {
            processedFiles = await protectUnlockedResults(
              processedFiles,
              validFiles,
              runtimeEndpoint,
            );
          }
        }

        // Normalize error flags across tool types: mark failures, clear successes
        try {
          const allInputIds = validFiles.map((f) => f.fileId);
          const okSet = new Set(successSourceIds);
          // Clear errors on successes
          for (const okId of okSet) {
            try {
              fileActions.clearFileError(okId);
            } catch (_e) {
              void _e;
            }
          }
          // Mark errors on inputs that didn't succeed
          for (const id of allInputIds) {
            if (!okSet.has(id) && !unprocessedSourceIds.includes(id)) {
              try {
                fileActions.markFileError(id);
              } catch (_e) {
                void _e;
              }
            }
          }
        } catch (_e) {
          void _e;
        }

        if (externalErrorFileIds.length > 0) {
          // If backend told us which sources failed, prefer that mapping
          successSourceIds = validFiles
            .map((f) => f.fileId)
            .filter(
              (id) =>
                !externalErrorFileIds.includes(id) &&
                !unprocessedSourceIds.includes(id),
            );
          // Also mark failed IDs immediately
          try {
            for (const badId of externalErrorFileIds) {
              fileActions.markFileError(badId as FileId);
            }
          } catch (_e) {
            void _e;
          }
        }

        if (dropIfCancelled()) return;

        if (processedFiles.length > 0) {
          assertFilesNotBlocked(policyIds);
          trackEditorOperation(
            config.operationType,
            successSourceIds.length || validFiles.length,
          );
          actions.setFiles(processedFiles);

          // Generate thumbnails and download URL concurrently
          actions.setGeneratingThumbnails(true);
          const [thumbnails, downloadInfo] = await Promise.all([
            generateThumbnails(processedFiles),
            createDownloadInfo(processedFiles, config.operationType),
          ]);
          actions.setGeneratingThumbnails(false);
          if (dropIfCancelled()) return;

          actions.setThumbnails(thumbnails);
          assertFilesNotBlocked(policyIds);

          // Determine whether outputs are new versions of their inputs or independent artifacts.
          // A version operation produces exactly one output per successful input, all in the same
          // format (e.g. compress, rotate, redact: 1→1 or N→N same extension).
          // Everything else — format conversions (ext change), merges (N→1), splits (1→N) —
          // produces outputs that have no meaningful parent-child relationship with the inputs.
          const isVersionOp =
            processedFiles.length > 0 &&
            successSourceIds.length === processedFiles.length &&
            successSourceIds.every((id, i) => {
              const inputFile = validFiles.find((f) => f.fileId === id);
              const inExt = inputFile?.name.split(".").pop()?.toLowerCase();
              const outExt = processedFiles[i].name
                .split(".")
                .pop()
                ?.toLowerCase();
              return inExt != null && inExt === outExt;
            });

          actions.setStatus("Generating metadata for processed files...");
          const processedFileMetadataArray = await Promise.all(
            processedFiles.map((file) => generateProcessedFileMetadata(file)),
          );
          if (dropIfCancelled()) return;

          const { inputFileIds, inputStirlingFileStubs } = buildInputTracking(
            validFiles,
            selectors,
          );

          // Set by both branches so the usage tracker can move each document's
          // tool chain from the inputs onto the outputs that replaced them.
          let producedFileIds: FileId[] = [];
          // Inputs left in the workbench - failed, or never attempted - keep their chain.
          let consumedInputIds: FileId[] = [];

          if (isVersionOp) {
            // Output is a modified version of the input — link it to the input's version chain.
            // The input is removed from the workbench and replaced in-place by the output.
            const downloadLocalPath =
              selectors.getStirlingFileStub(validFiles[0].fileId)
                ?.localFilePath ?? null;

            const newToolOperation: ToolOperation = {
              toolId: config.operationType,
              timestamp: Date.now(),
            };

            const successInputStubs = successSourceIds
              .map((id) => selectors.getStirlingFileStub(id))
              .filter(Boolean) as StirlingFileStub[];

            if (successInputStubs.length !== processedFiles.length) {
              console.warn(
                "[useToolOperation] Mismatch successInputStubs vs outputs",
                {
                  successInputStubs: successInputStubs.length,
                  outputs: processedFiles.length,
                },
              );
            }

            const { outputStirlingFileStubs, outputStirlingFiles } =
              buildOutputPairs(
                processedFiles,
                thumbnails,
                processedFileMetadataArray,
                (file, thumbnail, metadata, index) =>
                  createChildStub(
                    successInputStubs[index] ||
                      inputStirlingFileStubs[index] ||
                      inputStirlingFileStubs[0],
                    newToolOperation,
                    file,
                    metadata?.thumbnailUrl || thumbnail,
                    metadata,
                  ),
              );

            // Only consume inputs that successfully produced outputs
            const toConsumeInputIds = successSourceIds.filter((id) =>
              inputFileIds.includes(id),
            );
            consumedInputIds = toConsumeInputIds;
            console.debug("[useToolOperation] Consuming files (version)", {
              inputCount: inputFileIds.length,
              toConsume: toConsumeInputIds.length,
            });
            assertFilesNotBlocked(policyIds);
            const outputFileIds = await consumeFiles(
              toConsumeInputIds,
              outputStirlingFiles,
              outputStirlingFileStubs,
            );
            // Tell the viewer to follow the replacement file — consumeFiles prepends the new file
            // to the list, so activeFileIndex would point to the wrong file without this.
            if (outputFileIds.length === 1) setActiveFileId(outputFileIds[0]);
            producedFileIds = outputFileIds;

            // Notify on desktop when processing completes
            await notifyPdfProcessingComplete(outputFileIds.length);

            // Carry the desktop save path forward so the output can be saved back to the same file
            if (toConsumeInputIds.length === 1 && outputFileIds.length === 1) {
              const inputStub = selectors.getStirlingFileStub(
                toConsumeInputIds[0],
              );
              if (inputStub?.localFilePath) {
                fileActions.updateStirlingFileStub(outputFileIds[0], {
                  localFilePath: inputStub.localFilePath,
                });
              }
            }

            actions.setDownloadInfo(
              downloadInfo.url,
              downloadInfo.filename,
              downloadLocalPath,
              outputFileIds,
            );

            lastOperationRef.current = {
              inputFiles: extractFiles(validFiles),
              inputStirlingFileStubs: inputStirlingFileStubs.map((record) => ({
                ...record,
              })),
              outputFileIds,
            };

            // Outputs pair with the inputs that produced them, index for index, in this branch.
            continueResolutions({
              operation: config.operationType,
              inputFileIds: validFiles.map((file) => file.fileId),
              outputs: processedFiles.map((file, index) => ({
                file,
                fileId: outputFileIds[index] ?? null,
                sourceFileId: successSourceIds[index] ?? null,
              })),
            });
          } else {
            // Outputs are independent artifacts (format conversion, merge, split).
            // Create fresh root stubs with no parent chain, then swap out only the inputs
            // that successfully produced outputs — other workbench files are untouched.
            const { outputStirlingFileStubs, outputStirlingFiles } =
              buildOutputPairs(
                processedFiles,
                thumbnails,
                processedFileMetadataArray,
                (file, thumbnail, metadata) =>
                  createNewStirlingFileStub(
                    file,
                    undefined,
                    metadata?.thumbnailUrl || thumbnail,
                    metadata,
                  ),
              );

            const toConsumeInputIds = successSourceIds.filter((id) =>
              inputFileIds.includes(id),
            );
            consumedInputIds = toConsumeInputIds;
            console.debug("[useToolOperation] Consuming files (independent)", {
              inputCount: inputFileIds.length,
              toConsume: toConsumeInputIds.length,
            });
            assertFilesNotBlocked(policyIds);
            const outputFileIds = await consumeFiles(
              toConsumeInputIds,
              outputStirlingFiles,
              outputStirlingFileStubs,
            );
            producedFileIds = outputFileIds;

            // Notify on desktop when processing completes
            await notifyPdfProcessingComplete(outputFileIds.length);

            actions.setDownloadInfo(
              downloadInfo.url,
              downloadInfo.filename,
              null,
              outputFileIds,
            );

            // Send the user to the viewer for a single PDF output, otherwise the file editor
            const isSinglePdf =
              processedFiles.length === 1 &&
              processedFiles[0].type === "application/pdf";
            navActions.setWorkbench(isSinglePdf ? "viewer" : "fileEditor");

            lastOperationRef.current = {
              inputFiles: extractFiles(validFiles),
              inputStirlingFileStubs: inputStirlingFileStubs.map((record) => ({
                ...record,
              })),
              outputFileIds,
            };

            // No per-output provenance here, so only a one-in one-out run can be paired.
            continueResolutions({
              operation: config.operationType,
              inputFileIds: validFiles.map((file) => file.fileId),
              outputs: processedFiles.map((file, index) => ({
                file,
                fileId: outputFileIds[index] ?? null,
                sourceFileId: null,
              })),
            });
          }

          // Feeds the recommended-tools ranking and the workflow history. Sent
          // after the branch so each input document's chain can be carried onto
          // the outputs that replaced it.
          notifyToolCompleted({
            toolId: config.operationType,
            inputs: inputStirlingFileStubs.filter((stub) =>
              consumedInputIds.includes(stub.id),
            ),
            outputFileIds: producedFileIds,
          });
          onToolRunComplete();
        }
      } catch (error) {
        if (cancellation.signal.aborted) return;
        if (isSignupRequiredError(error)) {
          actions.setStatus("");
          return;
        }
        try {
          const handled = await handle422Error(error, (id) =>
            fileActions.markFileError(id as FileId),
          );
          if (handled) {
            actions.setStatus(
              "Process failed due to invalid/corrupted file(s)",
            );
            return;
          }
        } catch (_e) {
          void _e;
        }

        // The whole run failed, so every input is a casualty.
        reportFailure(
          error,
          validFiles.map((file) => file.fileId),
          runtimeEndpoint,
          params,
        );

        const errorMessage = await resolveToolErrorMessage(
          error,
          config.getErrorMessage,
        );
        if (cancellation.signal.aborted) return;
        actions.setError(errorMessage);
        actions.setStatus("");
      } finally {
        if (inspectionCancellation.current === cancellation)
          inspectionCancellation.current = null;
        window.removeEventListener(FILE_EVENTS.markError, errorListener);
        // Once a newer run has started it owns the loading state; a cancelled
        // run settling late must not mark that run finished.
        if (isLatestRun()) {
          runCancellation.current = null;
          actions.setLoading(false);
          actions.setProgress(null);
        }
      }
    },
    [
      t,
      config,
      actions,
      selectors,
      fileActions,
      addFiles,
      consumeFiles,
      navActions,
      processFiles,
      generateThumbnails,
      createDownloadInfo,
      cleanupBlobUrls,
      extractZipFiles,
      willUseCloud,
      checkCredits,
      continueResolutions,
      notificationsAvailable,
      onToolRunComplete,
      reportFailure,
      getCompatibleFiles,
    ],
  );

  const cancelOperation = useCallback(() => {
    inspectionCancellation.current?.abort();
    runCancellation.current?.abort();
    cancelApiCalls();
    actions.setLoading(false);
    actions.setProgress(null);
    actions.setStatus("Operation cancelled");
  }, [cancelApiCalls, actions]);

  const resetResults = useCallback(() => {
    cleanupBlobUrls();
    actions.resetResults();
    // Clear undo data when results are reset to prevent memory leaks
    lastOperationRef.current = null;
  }, [cleanupBlobUrls, actions]);

  // Cleanup on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      inspectionCancellation.current?.abort();
      lastOperationRef.current = null;
    };
  }, []);

  const undoOperation = useCallback(async () => {
    if (!lastOperationRef.current) {
      actions.setError(t("noOperationToUndo", "No operation to undo"));
      return;
    }

    const { inputFiles, inputStirlingFileStubs, outputFileIds } =
      lastOperationRef.current;

    // Validate that we have data to undo
    if (inputFiles.length === 0 || inputStirlingFileStubs.length === 0) {
      actions.setError(
        t("invalidUndoData", "Cannot undo: invalid operation data"),
      );
      return;
    }

    if (outputFileIds.length === 0) {
      actions.setError(
        t(
          "noFilesToUndo",
          "Cannot undo: no files were processed in the last operation",
        ),
      );
      return;
    }

    try {
      // Undo the consume operation
      await undoConsumeFiles(inputFiles, inputStirlingFileStubs, outputFileIds);

      // Clear results and operation tracking
      resetResults();
      lastOperationRef.current = null;

      // Show success message
      actions.setStatus(t("undoSuccess", "Operation undone successfully"));
    } catch (error) {
      let errorMessage = extractErrorMessage(error);

      // Provide more specific error messages based on error type
      const err = error as { message?: string; name?: string };
      if (err.message?.includes("Mismatch between input files")) {
        errorMessage = t(
          "undoDataMismatch",
          "Cannot undo: operation data is corrupted",
        );
      } else if (err.message?.includes("IndexedDB")) {
        errorMessage = t(
          "undoStorageError",
          "Undo completed but some files could not be saved to storage",
        );
      } else if (err.name === "QuotaExceededError") {
        errorMessage = t(
          "undoQuotaError",
          "Cannot undo: insufficient storage space",
        );
      }

      actions.setError(
        `${t("undoFailed", "Failed to undo operation")}: ${errorMessage}`,
      );

      // Don't clear the operation data if undo failed - user might want to try again
    }
  }, [undoConsumeFiles, resetResults, actions, t]);

  return {
    // State
    files: state.files,
    thumbnails: state.thumbnails,
    isGeneratingThumbnails: state.isGeneratingThumbnails,
    downloadUrl: state.downloadUrl,
    downloadFilename: state.downloadFilename,
    downloadLocalPath: state.downloadLocalPath,
    outputFileIds: state.outputFileIds,
    isLoading: state.isLoading,
    status: state.status,
    errorMessage: state.errorMessage,
    progress: state.progress,
    willUseCloud,

    // Actions
    getEligibleFiles,
    executeOperation,
    resetResults,
    clearError: actions.clearError,
    cancelOperation,
    undoOperation,
  };
};
