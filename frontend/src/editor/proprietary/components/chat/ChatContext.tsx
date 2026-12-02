import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { generateId } from "@editor/utils/generateId";
import { useAllFiles, useFileActions } from "@editor/contexts/FileContext";
import apiClient from "@editor/services/apiClient";
import { getAiBaseUrl } from "@editor/services/aiBaseUrl";
import { getAuthHeaders } from "@editor/services/apiClientSetup";
import { dispatchPaygLimitReached } from "@editor/services/usageLimitBridge";
import {
  reportAccountLinkBlock,
  reportFreeTierExhausted,
} from "@editor/services/accountLinkBlock";
import {
  createChildStub,
  generateProcessedFileMetadata,
} from "@editor/contexts/file/fileActions";
import {
  createNewStirlingFileStub,
  createStirlingFile,
  type StirlingFileStub,
} from "@editor/types/fileContext";
import type { ToolOperation } from "@editor/types/file";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import {
  assertSignedPdfsEditable,
  SignedPdfEditsBlockedError,
  signedPdfEditRefused,
  signedPdfEditsBlockedMessage,
} from "@editor/services/pdfSessionUnlock";
import { uploadSafeFormData } from "@editor/utils/inMemoryUpload";
import {
  UiActionHost,
  type UiActionBridge,
} from "@editor/components/chat/uiActions/UiActionHost";
import type {
  UiAction,
  UiActionReport,
  WorkbenchDescription,
} from "@editor/components/chat/uiActions/uiActionTypes";

export enum ChatRole {
  USER = "user",
  ASSISTANT = "assistant",
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  timestamp: number;
  /**
   * Tool endpoint paths executed during this assistant turn (e.g.
   * {@code /api/v1/general/rotate-pdf}). Populated for assistant messages when the workflow
   * ran one or more tools, in execution order. Undefined for user messages and for assistant
   * turns that answered without running any tool.
   */
  toolsUsed?: string[];
  /**
   * Full ordered progress log captured during the AI turn that produced this message.
   * Only set on assistant messages; used to render the "Ran for X seconds" collapsed
   * history dropdown above the response.
   */
  progressLog?: AiWorkflowProgress[];
  /** Wall-clock duration of the AI turn in milliseconds. Only set on assistant messages. */
  durationMs?: number;
  /** What the assistant did on screen this turn, in order. Only set for ui_actions replies. */
  uiActions?: UiActionReport[];
}

export enum AiWorkflowPhase {
  ANALYZING = "analyzing",
  CALLING_ENGINE = "calling_engine",
  EXTRACTING_CONTENT = "extracting_content",
  EXECUTING_TOOL = "executing_tool",
  PROCESSING = "processing",
  ENGINE_PROGRESS = "engine_progress",
}

/**
 * Engine-side progress detail for ENGINE_PROGRESS events. Mirrors the Python
 * {@code ProgressEvent} discriminated union (engine/src/stirling/contracts/progress.py)
 * and the Java {@code AiEngineProgressDetail} sealed interface; the {@code phase}
 * string is the discriminator. Field names are camelCase because the engine
 * serialises by alias.
 */
export interface WholeDocReadStartedDetail {
  phase: "whole_doc_read_started";
  question: string;
  pages: number;
  slices: number;
}

export interface WholeDocSliceDoneDetail {
  phase: "whole_doc_slice_done";
  completed: number;
  total: number;
  /** Page-range label, e.g. "pages=1-5". */
  pages: string;
  durationMs: number;
  excerpts: number;
  facts: number;
}

export interface WholeDocCompressionRoundDetail {
  phase: "whole_doc_compression_round";
  roundNumber: number;
  notesIn: number;
  groups: number;
}

export interface WholeDocReadDoneDetail {
  phase: "whole_doc_read_done";
  completed: number;
  slices: number;
  durationSeconds: number;
}

export type EngineProgressDetail =
  | WholeDocReadStartedDetail
  | WholeDocSliceDoneDetail
  | WholeDocCompressionRoundDetail
  | WholeDocReadDoneDetail;

/**
 * What we actually carry across the wire boundary: a known typed variant, or a
 * forward-compat shape with just the discriminator string. The "unknown" arm
 * exists so a new engine-side phase rolling out before a frontend update keeps
 * rendering the generic processing message instead of crashing the union.
 */
export interface UnknownEngineProgressDetail {
  phase: string;
}

export type AnyEngineProgressDetail =
  | EngineProgressDetail
  | UnknownEngineProgressDetail;

const KNOWN_ENGINE_PHASES = new Set<string>([
  "whole_doc_read_started",
  "whole_doc_slice_done",
  "whole_doc_compression_round",
  "whole_doc_read_done",
]);

export function isKnownEngineProgressDetail(
  detail: AnyEngineProgressDetail,
): detail is EngineProgressDetail {
  return KNOWN_ENGINE_PHASES.has(detail.phase);
}

export interface AiWorkflowProgress {
  phase: AiWorkflowPhase;
  /** Tool endpoint path currently executing, for EXECUTING_TOOL events. */
  tool?: string;
  /** 1-based step index, for EXECUTING_TOOL events. */
  stepIndex?: number;
  /** Total number of plan steps, for EXECUTING_TOOL events. */
  stepCount?: number;
  /**
   * Engine-side event payload, for ENGINE_PROGRESS events. Typed sub-phase
   * record (e.g. {@link WholeDocSliceDoneDetail}) the UI can render in detail.
   */
  engineDetail?: AnyEngineProgressDetail;
}

type AiWorkflowOutcome =
  | "answer"
  | "not_found"
  | "need_content"
  | "plan"
  | "need_clarification"
  | "cannot_do"
  | "tool_call"
  | "completed"
  | "unsupported_capability"
  | "cannot_continue"
  | "ui_actions";

interface AiWorkflowResultFile {
  /** Stirling file ID — download with /api/v1/general/files/{fileId}. */
  fileId: string;
  fileName: string;
  contentType: string;
  /**
   * Index into the files we sent that this output was derived from, or null/undefined when it has
   * no single source (merge, generated file). Used to replace that input in place as a new version.
   */
  sourceIndex?: number | null;
}

interface AiWorkflowResponse {
  outcome: AiWorkflowOutcome;
  answer?: string;
  summary?: string;
  rationale?: string;
  reason?: string;
  question?: string;
  capability?: string;
  message?: string;
  evidence?: Array<{ pageNumber: number; text: string }>;
  steps?: Array<Record<string, unknown>>;
  /** Steps to run on screen, for ui_actions outcomes. */
  actions?: UiAction[];
  /** Every file produced by the workflow (empty if the outcome has no files). */
  resultFiles?: AiWorkflowResultFile[];
  // Legacy single-file fields — mirror the first entry of resultFiles.
  fileId?: string;
  fileName?: string;
  contentType?: string;
  /**
   * Structured error code when a tool call inside the workflow was blocked (e.g.
   * PAYG_LIMIT_REACHED / FEATURE_DEGRADED). Present instead of a raw failure reason so the
   * client can pop the usage-limit modal. See {@link isPaygLimitCode}.
   */
  errorCode?: string;
  /** From the blocking 402: true → over spending cap, false/absent → free allowance spent. */
  errorSubscribed?: boolean;
}

/**
 * Usage-limit sentinels the agent can surface (matching the saas EntitlementGuard / apiClient
 * interceptor). When one of these is the result's errorCode, we open the usage-limit modal rather
 * than render the failure as chat text.
 */
const PAYG_LIMIT_CODES = new Set(["PAYG_LIMIT_REACHED", "FEATURE_DEGRADED"]);

function isPaygLimitCode(code: string | null | undefined): boolean {
  return code != null && PAYG_LIMIT_CODES.has(code);
}

interface ChatState {
  messages: ChatMessage[];
  isLoading: boolean;
  progress: AiWorkflowProgress | null;
  /** Ordered log of every progress event in the current request. UI shows the last N entries. */
  progressLog: AiWorkflowProgress[];
}

/**
 * Maximum number of progress steps retained in the live buffer.
 */
export const PROGRESS_LOG_MAX = 4;

type ChatAction =
  | { type: "ADD_MESSAGE"; message: ChatMessage }
  | { type: "SET_UI_ACTIONS"; messageId: string; uiActions: UiActionReport[] }
  | { type: "SET_LOADING"; loading: boolean }
  | { type: "SET_PROGRESS"; progress: AiWorkflowProgress | null }
  | { type: "APPEND_PROGRESS"; progress: AiWorkflowProgress }
  | { type: "CLEAR" };

function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "ADD_MESSAGE":
      return { ...state, messages: [...state.messages, action.message] };
    case "SET_UI_ACTIONS":
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === action.messageId
            ? { ...message, uiActions: action.uiActions }
            : message,
        ),
      };
    case "SET_LOADING":
      // Reset the log on both start (true) and end (false) of a request.
      return {
        ...state,
        isLoading: action.loading,
        progress: action.loading ? state.progress : null,
        progressLog: [],
      };
    case "SET_PROGRESS":
      return { ...state, progress: action.progress };
    case "APPEND_PROGRESS":
      // Cap the live buffer so each append copies at most PROGRESS_LOG_MAX elements
      return {
        ...state,
        progress: action.progress,
        progressLog:
          state.progressLog.length < PROGRESS_LOG_MAX
            ? [...state.progressLog, action.progress]
            : [
                ...state.progressLog.slice(1 - PROGRESS_LOG_MAX),
                action.progress,
              ],
      };
    case "CLEAR":
      return {
        ...state,
        messages: [],
        isLoading: false,
        progress: null,
        progressLog: [],
      };
  }
}

type TranslateFn = ReturnType<typeof useTranslation>["t"];

function formatWorkflowResponse(
  data: AiWorkflowResponse,
  t: TranslateFn,
): string {
  switch (data.outcome) {
    case "answer":
    case "completed":
      return data.answer ?? data.summary ?? t("chat.responses.done");
    case "ui_actions":
      return data.message ?? t("chat.responses.done");
    case "need_clarification":
      return data.question ?? t("chat.responses.need_clarification");
    case "cannot_do":
      return data.reason ?? t("chat.responses.cannot_do");
    case "not_found":
      return data.reason ?? t("chat.responses.not_found");
    case "unsupported_capability":
      return (
        data.message ??
        t("chat.responses.unsupported_capability", {
          capability: data.capability ?? "unknown",
        })
      );
    case "cannot_continue":
      return data.reason ?? t("chat.responses.cannot_continue");
    case "plan":
      return data.rationale
        ? `${data.rationale}\n\n${(data.steps ?? []).map((s, i) => `${i + 1}. ${JSON.stringify(s)}`).join("\n")}`
        : JSON.stringify(data.steps, null, 2);
    case "need_content":
    case "tool_call":
      return (
        data.rationale ??
        data.summary ??
        t("chat.responses.processing", { outcome: data.outcome })
      );
    default:
      return (
        data.answer ?? data.summary ?? data.message ?? JSON.stringify(data)
      );
  }
}

/**
 * Parses an SSE text stream and invokes callbacks for each named event.
 */
interface ProgressEvent {
  phase: string;
  timestamp: number;
  tool?: string;
  stepIndex?: number;
  stepCount?: number;
  engineDetail?: AnyEngineProgressDetail;
}

/** Reads any source not read yet; true when a tool the run used would rewrite a signed source. */
async function rewroteSignedSource(
  sources: readonly File[],
  tools: readonly string[],
  signal: AbortSignal,
): Promise<boolean> {
  try {
    for (const tool of tools)
      await assertSignedPdfsEditable(sources, tool, false, signal);
    return false;
  } catch (error) {
    if (error instanceof SignedPdfEditsBlockedError) return true;
    throw error;
  }
}

async function consumeSSEStream(
  response: Response,
  handlers: {
    onProgress: (data: ProgressEvent) => void;
    onResult: (data: AiWorkflowResponse) => void;
    onError: (data: { message: string }) => void;
  },
) {
  if (!response.body) {
    throw new Error("Response body is null");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE frames are separated by double newlines
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let dataPayload = "";
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataPayload += line.slice(5);
          }
        }

        if (dataPayload) {
          try {
            const parsed = JSON.parse(dataPayload);
            if (currentEvent === "progress") {
              handlers.onProgress(parsed);
            } else if (currentEvent === "result") {
              handlers.onResult(parsed);
            } else if (currentEvent === "error") {
              handlers.onError(parsed);
            }
          } catch {
            // Skip malformed JSON frames
          }
        }
        currentEvent = "";
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}

interface ChatContextValue {
  messages: ChatMessage[];
  isLoading: boolean;
  progress: AiWorkflowProgress | null;
  /** Ordered log of every progress event for the current in-flight request. */
  progressLog: AiWorkflowProgress[];
  sendMessage: (content: string) => Promise<void>;
  cancelMessage: () => void;
  /** Abort any in-flight request and reset the chat to an empty conversation. */
  clearChat: () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

const initialState: ChatState = {
  messages: [],
  isLoading: false,
  progress: null,
  progressLog: [],
};

export function ChatProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const [state, dispatch] = useReducer(chatReducer, initialState);
  const { files: activeFiles, fileStubs: activeFileStubs } = useAllFiles();
  const { actions: fileActions } = useFileActions();
  const abortRef = useRef<AbortController | null>(null);
  const messagesRef = useRef<ChatMessage[]>(state.messages);
  messagesRef.current = state.messages;
  // Hold the latest files in refs so sendMessage's identity does not change on
  // every file operation. Otherwise a new sendMessage (and thus a new context
  // value) would be created on each file change, re-rendering every useChat()
  // consumer. sendMessage reads .current at call time, so it still sees the
  // current files.
  const activeFilesRef = useRef(activeFiles);
  activeFilesRef.current = activeFiles;
  const activeFileStubsRef = useRef(activeFileStubs);
  activeFileStubsRef.current = activeFileStubs;
  const uiActionBridge = useRef<UiActionBridge | null>(null);

  // Download a File from the Stirling files endpoint.
  const downloadFile = useCallback(
    async (descriptor: AiWorkflowResultFile): Promise<File> => {
      // AI result files live on the backend that ran the workflow (the connected
      // server on desktop), so fetch from the AI base, not the local backend.
      const response = await apiClient.get<Blob>(
        `${await getAiBaseUrl()}/api/v1/general/files/${descriptor.fileId}`,
        { responseType: "blob" },
      );
      return new File([response.data], descriptor.fileName, {
        type: descriptor.contentType ?? response.data.type,
      });
    },
    [],
  );

  // Import the files produced by an AI workflow result into FileContext.
  //
  // Each output carries a sourceIndex telling us which input it came from. An input that produced
  // exactly one output is replaced in place as a new version of that file; everything else (merge,
  // split, generated files, or an input that produced nothing) is added as a fresh root and leaves
  // the original files untouched — we never remove or deselect a file the workflow didn't clearly
  // transform 1:1.
  const importResultFile = useCallback(
    async (
      result: AiWorkflowResponse,
      sourceStubs: StirlingFileStub[],
    ): Promise<void> => {
      const descriptors = result.resultFiles?.length
        ? result.resultFiles
        : result.fileId && result.fileName && result.contentType
          ? [
              {
                fileId: result.fileId,
                fileName: result.fileName,
                contentType: result.contentType,
              } satisfies AiWorkflowResultFile,
            ]
          : [];
      if (descriptors.length === 0) return;

      const files = await Promise.all(descriptors.map(downloadFile));

      if (sourceStubs.length > 0) {
        const operation: ToolOperation = {
          toolId: "ai-workflow",
          timestamp: Date.now(),
        };
        // Resolve each output to the input it came from (sourceIndex, from the backend).
        const sourceForOutput = descriptors.map((descriptor) => {
          const idx = descriptor.sourceIndex;
          return typeof idx === "number" && idx >= 0 && idx < sourceStubs.length
            ? sourceStubs[idx]
            : null;
        });
        // Only replace a source in place when it maps to exactly one output (a clean 1:1 transform).
        // A split (one input → many outputs) or a source shared by several outputs stays a set of
        // fresh roots so we don't collapse them onto one version chain.
        const outputsPerSource = new Map<StirlingFileStub["id"], number>();
        for (const source of sourceForOutput) {
          if (source) {
            outputsPerSource.set(
              source.id,
              (outputsPerSource.get(source.id) ?? 0) + 1,
            );
          }
        }
        // consumeFiles takes the stubs as final and never hydrates them, so
        // without page metadata here the page editor waits on it forever.
        const metadata = await Promise.all(
          files.map((file) => generateProcessedFileMetadata(file)),
        );
        const consumedIds: StirlingFileStub["id"][] = [];
        const stubs = files.map((file, i) => {
          const source = sourceForOutput[i];
          const thumbnail = metadata[i]?.thumbnailUrl;
          if (source && outputsPerSource.get(source.id) === 1) {
            consumedIds.push(source.id);
            return createChildStub(
              source,
              operation,
              file,
              thumbnail,
              metadata[i],
            );
          }
          return createNewStirlingFileStub(
            file,
            undefined,
            thumbnail,
            metadata[i],
          );
        });
        const stirlingFiles = files.map((file, i) =>
          createStirlingFile(file, stubs[i].id),
        );
        // Consume only the inputs we actually versioned; unrelated files are left in place.
        await fileActions.consumeFiles(consumedIds, stirlingFiles, stubs);
      } else {
        // No inputs: pass raw files so addFiles assigns consistent IDs. Pre-assigning stub IDs
        // here would cause a fileId mismatch in filesRef, making getFiles() clone the file
        // on every render and breaking useFileWithUrl's memoisation (continuous PDF reloads).
        await fileActions.addFiles(files, { selectFiles: true });
      }
    },
    [fileActions, downloadFile],
  );

  const cancelMessage = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const clearChat = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: "CLEAR" });
  }, []);

  const sendMessage = useCallback(
    async (content: string) => {
      // Abort any in-flight request
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const priorMessages = messagesRef.current;
      // Snapshot the files at send time so the upload AND the result-import both
      // act on what the user actually sent — not on whatever the workbench holds
      // when the (possibly many-seconds-later) result arrives.
      const sourceFiles = activeFilesRef.current;
      const sourceStubs = activeFileStubsRef.current;
      const startTime = Date.now();
      // Mirror every progress event locally so we can attach the full log to
      // the assistant message when the result arrives — without needing a ref
      // into the reducer state.
      const progressLogLocal: AiWorkflowProgress[] = [];

      const userMessage: ChatMessage = {
        id: generateId(),
        role: ChatRole.USER,
        content,
        timestamp: Date.now(),
      };
      dispatch({ type: "ADD_MESSAGE", message: userMessage });
      dispatch({ type: "SET_LOADING", loading: true });
      dispatch({ type: "SET_PROGRESS", progress: null });

      try {
        const formData = new FormData();
        formData.append("userMessage", content);
        // The engine replies in this language instead of guessing.
        if (i18n.language) formData.append("locale", i18n.language);
        sourceFiles.forEach((file, i) => {
          formData.append(`fileInputs[${i}].fileInput`, file);
        });
        priorMessages.forEach((message, i) => {
          formData.append(`conversationHistory[${i}].role`, message.role);
          formData.append(`conversationHistory[${i}].content`, message.content);
        });
        const workbench = uiActionBridge.current?.describeWorkbench();
        if (workbench) appendWorkbench(formData, workbench);
        const response = await fetch(
          `${await getAiBaseUrl()}/api/v1/ai/orchestrate/stream`,
          {
            method: "POST",
            body: await uploadSafeFormData(formData),
            headers: await getAuthHeaders(),
            credentials: "include",
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          let detail: string | undefined;
          let limitHandled = false;
          try {
            const body = await response.json();
            const code = typeof body?.error === "string" ? body.error : null;
            // A 402 carrying a usage-limit sentinel means the agent call itself was gated.
            // Fire the usage-limit modal (free → subscribe, subscribed → raise cap) and show a
            // brief line below — not a generic "engine failed" error.
            if (reportAccountLinkBlock({ status: response.status, body })) {
              limitHandled = true;
            } else if (response.status === 402 && isPaygLimitCode(code)) {
              dispatchPaygLimitReached(
                typeof body?.subscribed === "boolean" ? body.subscribed : null,
              );
              limitHandled = true;
            } else {
              detail =
                body?.message ??
                body?.detail ??
                body?.error ??
                (Array.isArray(body?.errors)
                  ? body.errors[0]?.message
                  : undefined);
            }
          } catch {
            // non-JSON body — ignore
          }
          if (limitHandled) {
            dispatch({ type: "SET_PROGRESS", progress: null });
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: generateId(),
                role: ChatRole.ASSISTANT,
                content: t(
                  "chat.responses.usage_limit_reached",
                  "You've reached your usage limit. Check your plan options to keep going.",
                ),
                timestamp: Date.now(),
              },
            });
            return;
          }
          throw new Error(
            detail ?? `AI engine request failed: ${response.status}`,
          );
        }

        let receivedResult = false;
        let handledResult: Promise<void> = Promise.resolve();
        const toolsUsed: string[] = [];
        let refused = false;
        const refuseSignedEdit = () => {
          refused = true;
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: generateId(),
              role: ChatRole.ASSISTANT,
              content: signedPdfEditsBlockedMessage(),
              timestamp: Date.now(),
            },
          });
        };

        const showResult = (data: AiWorkflowResponse) => {
          // The agent's tool calls run server-side, so a usage-limit 402 surfaces here on the
          // result (not via the apiClient interceptor that pops the modal for direct calls).
          // Fire the matching modal and replace the raw "tool failed: 402…" reason with a
          // brief, non-alarming line.
          const localLimit = data.errorCode === "FREE_TIER_EXHAUSTED";
          const isLimit = localLimit || isPaygLimitCode(data.errorCode);
          if (localLimit) {
            reportFreeTierExhausted();
          } else if (isLimit) {
            dispatchPaygLimitReached(data.errorSubscribed ?? null);
          }
          const replyContent = isLimit
            ? t(
                "chat.responses.usage_limit_reached",
                "You've reached your usage limit. Check your plan options to keep going.",
              )
            : formatWorkflowResponse(data, t);
          const replyId = generateId();
          const uiActions = isLimit ? [] : (data.actions ?? []);
          dispatch({
            type: "ADD_MESSAGE",
            message: {
              id: replyId,
              role: ChatRole.ASSISTANT,
              content: replyContent,
              timestamp: Date.now(),
              uiActions:
                uiActions.length > 0
                  ? uiActions.map(() => ({
                      label: t("chat.uiActions.working", "Working on it"),
                      status: "running",
                    }))
                  : undefined,
              toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
              progressLog:
                progressLogLocal.length > 0 ? [...progressLogLocal] : undefined,
              durationMs: Date.now() - startTime,
            },
          });
          if (uiActions.length > 0 && uiActionBridge.current) {
            void uiActionBridge.current.run(uiActions).then((reports) =>
              dispatch({
                type: "SET_UI_ACTIONS",
                messageId: replyId,
                uiActions: reports,
              }),
            );
          }
          if (data.fileId || data.resultFiles?.length) {
            importResultFile(data, sourceStubs).catch((err) => {
              console.error("Failed to import AI result file", err);
              dispatch({
                type: "ADD_MESSAGE",
                message: {
                  id: generateId(),
                  role: ChatRole.ASSISTANT,
                  content: "The file was processed but I couldn't download it.",
                  timestamp: Date.now(),
                },
              });
            });
          }
        };

        await consumeSSEStream(response, {
          onProgress: (data) => {
            if (refused) return;
            if (
              data.phase === AiWorkflowPhase.EXECUTING_TOOL &&
              typeof data.tool === "string"
            ) {
              const tool = data.tool;
              toolsUsed.push(tool);
              if (
                sourceFiles.some((file) =>
                  signedPdfEditRefused(getPdfAccess(file), tool),
                )
              ) {
                dispatch({ type: "SET_PROGRESS", progress: null });
                refuseSignedEdit();
                controller.abort();
                return;
              }
            }
            const progressItem: AiWorkflowProgress = {
              phase: data.phase as AiWorkflowPhase,
              tool: data.tool,
              stepIndex: data.stepIndex,
              stepCount: data.stepCount,
              engineDetail: data.engineDetail,
            };
            progressLogLocal.push(progressItem);
            dispatch({ type: "APPEND_PROGRESS", progress: progressItem });
          },
          onResult: (data) => {
            receivedResult = true;
            if (refused) return;
            dispatch({ type: "SET_PROGRESS", progress: null });
            handledResult = rewroteSignedSource(
              sourceFiles,
              toolsUsed,
              controller.signal,
            ).then((refused) => {
              if (controller.signal.aborted || abortRef.current !== controller)
                return;
              if (refused) refuseSignedEdit();
              else showResult(data);
            });
          },
          onError: (data) => {
            receivedResult = true;
            dispatch({ type: "SET_PROGRESS", progress: null });
            dispatch({
              type: "ADD_MESSAGE",
              message: {
                id: generateId(),
                role: ChatRole.ASSISTANT,
                content: data.message || "Something went wrong.",
                timestamp: Date.now(),
              },
            });
          },
        });

        await handledResult;
        if (!receivedResult) {
          throw new Error("Stream ended without a result");
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        const err = e as Error;
        const isEngineError =
          err.message.startsWith("AI engine request failed:") ||
          err.message === "Stream ended without a result";
        const content = isEngineError
          ? "Failed to get a response. The AI engine may not be available yet."
          : (err.message ??
            "Failed to get a response. The AI engine may not be available yet.");
        dispatch({ type: "SET_PROGRESS", progress: null });
        dispatch({
          type: "ADD_MESSAGE",
          message: {
            id: generateId(),
            role: ChatRole.ASSISTANT,
            content,
            timestamp: Date.now(),
          },
        });
      } finally {
        dispatch({ type: "SET_LOADING", loading: false });
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [importResultFile],
  );

  // Memoize the context value so it only changes when chat state changes — not
  // on every file operation. With sendMessage/cancelMessage/clearChat all stable,
  // useChat() consumers re-render only when messages/loading/progress change.
  const value = useMemo<ChatContextValue>(
    () => ({
      messages: state.messages,
      isLoading: state.isLoading,
      progress: state.progress,
      progressLog: state.progressLog,
      sendMessage,
      cancelMessage,
      clearChat,
    }),
    [
      state.messages,
      state.isLoading,
      state.progress,
      state.progressLog,
      sendMessage,
      cancelMessage,
      clearChat,
    ],
  );

  return (
    <ChatContext.Provider value={value}>
      {children}
      <UiActionHost bridge={uiActionBridge} thinking={state.isLoading} />
    </ChatContext.Provider>
  );
}

/** Field names follow Spring's form binding into the Java `AiWorkbenchState`. */
function appendWorkbench(
  formData: FormData,
  workbench: WorkbenchDescription,
): void {
  formData.append("workbench.view", workbench.view);
  if (workbench.tool) formData.append("workbench.tool", workbench.tool);
  if (workbench.viewerFileId) {
    formData.append("workbench.viewerFileId", workbench.viewerFileId);
  }
  if (workbench.viewerPage != null) {
    formData.append("workbench.viewerPage", String(workbench.viewerPage));
  }
  workbench.files.forEach((file, i) => {
    formData.append(`workbench.files[${i}].id`, file.id);
    formData.append(`workbench.files[${i}].name`, file.name);
    formData.append(`workbench.files[${i}].selected`, String(file.selected));
    if (file.pageCount != null) {
      formData.append(
        `workbench.files[${i}].pageCount`,
        String(file.pageCount),
      );
    }
  });
}

export function useChat(): ChatContextValue {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error("useChat must be used within a ChatProvider");
  }
  return context;
}
