import { lazy, type ComponentType } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { StirlingFile } from "@editor/types/fileContext";
import type { ResponseHandler } from "@editor/utils/toolResponseProcessor";
import { ToolId } from "@editor/types/toolId";
import type { AppConfig } from "@editor/types/appConfig";
import type { ProcessingProgress } from "@editor/hooks/tools/shared/useToolState";
import {
  TOOL_FILE_FIELDS,
  type ToolApiParams,
  type ToolEndpoint,
} from "@editor/types/toolApiTypes";

export type { ProcessingProgress, ResponseHandler };

/** What a tool's `resolveDefaultParameters` may read, supplied by whatever composes the tool. */
export interface ToolDefaultsContext {
  /** The server's app config, or null while it has not loaded. */
  appConfig: AppConfig | null;
  /** The UI language, as i18next reports it. */
  language: string;
  /** The app's query cache, holding server data loaded at app start. */
  queryClient: QueryClient;
}

/**
 * A tool operation's backend endpoint, checked against the generated ToolEndpoint
 * set, or `null` when the operation has no backend endpoint.
 */
export type ToolOperationEndpoint = ToolEndpoint | null;

export enum ToolType {
  singleFile,
  multiFile,
  custom,
}

/**
 * Reason the execute button is disabled. Resolved to a translated tooltip by OperationButton.
 * null means the button is enabled.
 */
export type ExecuteDisabledReason =
  | "endpointUnavailable"
  | "filesLoading"
  | "noFiles"
  | "invalidParams"
  | "viewerMode"
  | null;

/**
 * Result from custom processor with optional metadata about input consumption.
 */
export interface CustomProcessorResult {
  /** Processed output files */
  files: File[];
  /**
   * When true, marks all input files as successfully consumed regardless of output count.
   * Use when operation combines N inputs into fewer outputs (e.g., 3 images → 1 PDF).
   * When false/undefined, uses filename-based mapping to determine which inputs succeeded.
   */
  consumedAllInputs?: boolean;
  /**
   * The inputs, as passed to the processor, that produced output. Replaces the filename-based
   * mapping, which cannot pair an output named differently from its input.
   */
  succeededInputs?: File[];
  /**
   * Inputs that completed but had nothing to produce, such as a PDF with no tables: left in place
   * and not flagged as failed.
   */
  skippedInputs?: File[];
}

/**
 * The parameter keys that carry a supporting file - a `File` or `File[]` value the tool sends
 * beyond its primary document. Derived from the tool's own parameter type, so a file field can only
 * ever be declared against a param that genuinely holds a file.
 */
export type FileParamKey<TParams> = {
  [K in keyof TParams]-?: NonNullable<TParams[K]> extends File | File[]
    ? K
    : never;
}[keyof TParams] &
  string;

/**
 * The backend multipart file fields an endpoint accepts, from the generated {@link TOOL_FILE_FIELDS}
 * (which the spec derives from the Java MultipartFile params). `never` for an endpoint that takes no
 * supporting files. This is what makes a rename override's `field` a checked name, not a free string.
 */
export type BackendFileField<TEndpoint> =
  TEndpoint extends keyof typeof TOOL_FILE_FIELDS
    ? (typeof TOOL_FILE_FIELDS)[TEndpoint][number]
    : never;

/**
 * A remap for the rare case where a tool's frontend file param has a different name from the backend
 * field it is sent under. Both sides are checked: `field` must be one of the endpoint's generated
 * backend file fields, and `param` a real file param of the tool. Same-name fields need no entry -
 * they are derived from {@link TOOL_FILE_FIELDS} directly.
 */
export interface FileParamOverride<TParams, TEndpoint> {
  field: BackendFileField<TEndpoint>;
  param: FileParamKey<TParams>;
}

/**
 * Configuration for tool operations defining processing behavior and API integration.
 *
 * Supports three patterns:
 * 1. Single-file tools: toolType: singleFile, processes files individually
 * 2. Multi-file tools: toolType: multiFile, single API call with all files
 * 3. Complex tools: toolType: custom, customProcessor handles all processing logic
 */
interface BaseToolOperationConfig<TParams, TEndpoint extends ToolEndpoint> {
  /** Operation identifier for tracking and logging */
  operationType: ToolId;

  /**
   * Prefix added to processed filenames (e.g., 'compressed_', 'split_').
   * Only generally useful for multiFile interfaces.
   */
  filePrefix?: string;

  /**
   * Whether to preserve the filename provided by the backend in response headers.
   * When true, ignores filePrefix and uses the filename from Content-Disposition header.
   * Useful for tools like auto-rename where the backend determines the final filename.
   */
  preserveBackendFilename?: boolean;

  /** How to handle API responses (e.g., ZIP extraction, single file response) */
  responseHandler?: ResponseHandler;

  /** Extract user-friendly error messages from API errors */
  getErrorMessage?: (error: unknown) => string;

  /** Default parameter values for automation */
  defaultParameters?: TParams;

  /**
   * Defaults that depend on the server or the browser, for adding the tool
   * without mounting its settings. The settings component applies the same
   * values itself when it mounts, so the two must agree. Resolves to the fields
   * to set over `defaultParameters`; empty when none apply.
   */
  resolveDefaultParameters?: (
    context: ToolDefaultsContext,
  ) => Promise<Partial<TParams>>;

  /**
   * Rename overrides for supporting-file params. The set of a tool's file fields is derived from the
   * generated {@link TOOL_FILE_FIELDS} (spec-sourced), keyed by the backend field name; declare an
   * override only when a backend field maps to a differently-named frontend param, so a step composer
   * can bind the stored file to the right param. Omitted by the common case where field == param.
   */
  fileParamOverrides?: readonly FileParamOverride<TParams, TEndpoint>[];

  /**
   * Whether these parameters are complete enough to run. The same predicate a tool gives
   * `useBaseParameters` as its `validateFn`, so the Run button in the editor and anything composing
   * the tool without rendering it (a pipeline step, an AI-authored plan) agree on what "configured"
   * means. Absent means the tool runs happily on its defaults.
   */
  validateParams?: (params: TParams) => boolean;

  /**
   * Typed frontend params -> backend request model. When a tool provides this,
   * it is the spec-checked source of truth for the request body and its
   * buildFormData is derived from it via objectToFormData. Bound to the tool's
   * endpoint, so a spec rename of that endpoint's model breaks the build here.
   */
  toApiParams?(params: TParams): ToolApiParams[TEndpoint];

  /**
   * Backend request model -> partial frontend params, so a stored API call
   * can be re-hydrated into this tool's settings UI.
   */
  fromApiParams?(apiParams: ToolApiParams[TEndpoint]): Partial<TParams>;

  /**
   * Whether a stored step belongs to this tool, used only to tell apart tools that share an endpoint.
   * Receives the raw stored request body. Absent means the tool is the general owner of its
   * endpoint and claims any step no specialised sibling claims.
   */
  claimsStoredStep?(apiParams: Record<string, unknown>): boolean;

  /**
   * For custom tools: if true, success implies all input files were successfully processed.
   * Use this for tools like Automate or Merge where Many-to-One relationships exist
   * and exact input-output mapping is difficult.
   */
  consumesAllInputs?: boolean;
}

interface SingleFileToolBody<
  TParams,
  TEndpoint extends ToolEndpoint,
> extends BaseToolOperationConfig<TParams, TEndpoint> {
  /** This tool processes one file at a time. */
  toolType: ToolType.singleFile;

  /**
   * Backend endpoint key for these parameters, for a tool whose URL covers work that
   * needs different server dependencies. Absent means the key follows from the URL.
   */
  endpointName?: (params: TParams) => string;

  /** Builds FormData for API request. */
  buildFormData: (params: TParams, file: File) => FormData;

  /**
   * Parameters for each file of a batch, in order, for a tool whose request for one
   * file depends on the files before it (Bates numbers carry on from the previous
   * file). Absent means every file gets the same parameters.
   */
  paramsPerFile?: (params: TParams, files: File[]) => Promise<TParams[]>;

  /**
   * Whether one failed file stops the batch and leaves every file unchanged, for a
   * batch whose outputs only make sense together. Absent means the files that
   * succeed are kept.
   */
  allOrNothing?: (params: TParams) => boolean;

  customProcessor?: undefined;
}

/** Single-file tool config; see {@link EndpointBinding} for the endpoint/endpoints rule. */
export type SingleFileToolOperationConfig<
  TParams,
  TEndpoint extends ToolEndpoint = ToolEndpoint,
> = SingleFileToolBody<TParams, TEndpoint> &
  EndpointBinding<TParams, TEndpoint>;

interface MultiFileToolBody<
  TParams,
  TEndpoint extends ToolEndpoint,
> extends BaseToolOperationConfig<TParams, TEndpoint> {
  /** This tool processes multiple files at once. */
  toolType: ToolType.multiFile;

  /** Prefix added to processed filename (e.g., 'merged_', 'split_') */
  filePrefix: string;

  /**
   * Extension to use when the response content cannot be identified at all
   * (unknown MIME type and no recognized byte signature). Only declare this
   * when the backend contract guarantees the output format: merge always
   * returns a PDF (MergeController: produces ToolFormat.PDF) and so does
   * create-portfolio (PortfolioController: produces ToolFormat.PDF). When
   * absent, unidentified content keeps no extension instead of being
   * mislabelled — see useToolOperation.
   */
  expectedOutputExtension?: string;

  /** Builds FormData for API request. */
  buildFormData: (params: TParams, files: File[]) => FormData;

  customProcessor?: undefined;
}

/** Multi-file counterpart of {@link SingleFileToolOperationConfig}. */
export type MultiFileToolOperationConfig<
  TParams,
  TEndpoint extends ToolEndpoint = ToolEndpoint,
> = MultiFileToolBody<TParams, TEndpoint> & EndpointBinding<TParams, TEndpoint>;

export interface CustomToolOperationConfig<
  TParams,
> extends BaseToolOperationConfig<TParams, ToolEndpoint> {
  /** This tool has custom behaviour. */
  toolType: ToolType.custom;

  buildFormData?: undefined;

  /**
   * Optional endpoint for routing decisions (credit check, cloud detection).
   * Not used for the API call itself — customProcessor handles that directly.
   * Provide a function when the endpoint depends on runtime parameters.
   */
  endpoint?: string | ((params: TParams) => string | undefined);

  /**
   * The full set of endpoints a dynamic (function) `endpoint` may resolve to. A custom tool whose
   * endpoint is chosen from frontend-only parameters (e.g. convert's from/to selectors) declares it
   * so a stored step maps back to this tool by endpoint membership - see findToolByEndpoint - which
   * replaying the endpoint function against the stored body alone could not recover. Omit for a
   * static endpoint.
   */
  endpoints?: readonly ToolEndpoint[];

  /**
   * Custom processing logic that completely bypasses standard file processing.
   * This tool handles all API calls, response processing, and file creation.
   * Use for tools with complex routing logic or non-standard processing requirements.
   *
   * Returns CustomProcessorResult with:
   * - files: Processed output files
   * - consumedAllInputs: true if operation combines N inputs → fewer outputs
   */
  customProcessor: (
    params: TParams,
    files: File[],
  ) => Promise<CustomProcessorResult>;
}

export type ToolOperationConfig<
  TParams = void,
  TEndpoint extends ToolEndpoint = ToolEndpoint,
> =
  | SingleFileToolOperationConfig<TParams, TEndpoint>
  | MultiFileToolOperationConfig<TParams, TEndpoint>
  | CustomToolOperationConfig<TParams>;

/**
 * A static `endpoint` declares no set; a dynamic (function) `endpoint` must declare its full
 * `endpoints` set, which is how findToolByEndpoint maps a stored step back to its tool when the
 * endpoint-selecting parameter is frontend-only.
 */
type EndpointBinding<TParams, TEndpoint extends ToolEndpoint> =
  | { endpoint: TEndpoint | null; endpoints?: never }
  | {
      endpoint: (params: TParams) => TEndpoint | null;
      endpoints: readonly TEndpoint[];
    };

/** Union-distributing Omit, so stripping a key from a discriminated config keeps its branches. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/**
 * Define a single-file tool's operation config. Infers the endpoint literal from
 * `endpoint` and binds toApiParams/fromApiParams to that endpoint's request
 * model, so a mapper cannot silently drift from the generated spec.
 */
export function defineSingleFileTool<
  TParams,
  const TEndpoint extends ToolEndpoint,
>(
  config: DistributiveOmit<
    SingleFileToolOperationConfig<TParams, TEndpoint>,
    "toolType"
  >,
): SingleFileToolOperationConfig<TParams, TEndpoint> {
  return {
    ...config,
    toolType: ToolType.singleFile,
  };
}

/** Multi-file counterpart of {@link defineSingleFileTool}. */
export function defineMultiFileTool<
  TParams,
  const TEndpoint extends ToolEndpoint,
>(
  config: DistributiveOmit<
    MultiFileToolOperationConfig<TParams, TEndpoint>,
    "toolType"
  >,
): MultiFileToolOperationConfig<TParams, TEndpoint> {
  return {
    ...config,
    toolType: ToolType.multiFile,
  };
}

/**
 * Custom-processor counterpart of {@link defineSingleFileTool}, for tools whose
 * customProcessor owns the API calls and file handling. Rejects fields that
 * belong to the file-based patterns (e.g. buildFormData) and any property not on
 * the config, so a stray or stale field is a build error rather than dead weight.
 */
export function defineCustomTool<TParams>(
  config: Omit<CustomToolOperationConfig<TParams>, "toolType">,
): CustomToolOperationConfig<TParams> {
  return { ...config, toolType: ToolType.custom };
}

/**
 * One generic source-of-truth for the props every automation settings component
 * accepts: the tool's parameters plus a typed change handler.
 */
export interface ToolAutomationSettingsProps<TParams> {
  parameters: TParams;
  onParameterChange: <K extends keyof TParams>(
    key: K,
    value: TParams[K],
  ) => void;
  disabled?: boolean;
}

/**
 * Erased parameter shape stored in the registry. Spreadable and callable, so
 * consumers can merge defaults and invoke buildFormData/customProcessor/endpoint
 * without per-tool type knowledge.
 */
export type ErasedToolParams = Record<string, unknown>;

export type RegistryToolOperationConfig = ToolOperationConfig<ErasedToolParams>;
export type RegistryAutomationSettings = ComponentType<
  ToolAutomationSettingsProps<ErasedToolParams>
> | null;

/**
 * Store a tool's typed operationConfig in the registry. The input is validated as
 * a real ToolOperationConfig<TParams>, then TParams is erased here. TParams is
 * invariant in ToolOperationConfig, so the erasure cannot be a plain assignment;
 * the `as unknown as` is the localized existential boundary.
 */
export function asRegistryConfig<TParams>(
  config: ToolOperationConfig<TParams>,
): RegistryToolOperationConfig {
  return config as unknown as RegistryToolOperationConfig;
}

/**
 * Lazily load a tool's automation settings component for the registry. The loaded
 * component is validated against ToolAutomationSettingsProps<TParams> (inferred
 * from the module), then erased to the registry's shared props shape.
 */
export function lazySettings<TParams>(
  loader: () => Promise<{
    default: ComponentType<ToolAutomationSettingsProps<TParams>>;
  }>,
): RegistryAutomationSettings {
  return lazy(loader) as unknown as RegistryAutomationSettings;
}

/**
 * Complete tool operation interface returned by useToolOperation.
 */
export interface ToolOperationHook<TParams = void> {
  // State
  files: File[];
  thumbnails: string[];
  isGeneratingThumbnails: boolean;
  downloadUrl: string | null;
  downloadFilename: string;
  downloadLocalPath?: string | null;
  outputFileIds?: string[] | null;
  isLoading: boolean;
  status: string;
  errorMessage: string | null;
  progress: ProcessingProgress | null;
  willUseCloud?: boolean;

  // Actions
  /** Non-empty inputs accepted for the current params, using FileContext's protection metadata.
   * Operations with their own execution path can omit this to retain their own selection rules. */
  getEligibleFiles?: (
    params: TParams,
    selectedFiles: StirlingFile[],
  ) => StirlingFile[];
  executeOperation: (
    params: TParams,
    selectedFiles: StirlingFile[],
  ) => Promise<void>;
  resetResults: () => void;
  clearError: () => void;
  cancelOperation: () => void;
  undoOperation: () => Promise<void>;
}
