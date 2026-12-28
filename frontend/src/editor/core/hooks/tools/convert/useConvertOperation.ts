import { useCallback, useMemo } from "react";
import axios from "axios";
import apiClient from "@editor/services/apiClient";
import { serverErrorReason } from "@editor/services/errorUtils";
import { useTranslation } from "react-i18next";
import {
  validateConvertParameters,
  ConvertParameters,
  defaultParameters,
} from "@editor/hooks/tools/convert/useConvertParameters";
import { createFileFromApiResponse } from "@editor/utils/fileResponseUtils";
import { splitFileName } from "@editor/utils/fileUtils";
import {
  useToolOperation,
  defineCustomTool,
  CustomProcessorResult,
} from "@editor/hooks/tools/shared/useToolOperation";
import {
  getEndpointUrl,
  getEndpointName,
  isImageFormat,
} from "@editor/utils/convertUtils";
import {
  isToolEndpoint,
  type ToolApiParams,
  type ToolEndpoint,
} from "@editor/hooks/tools/shared/toolApiMapping";
import {
  CONVERSION_ENDPOINTS,
  COLOR_TYPES,
  OUTPUT_OPTIONS,
  FIT_OPTIONS,
  TABLE_DETECTION_LEVELS,
  type TableDetection,
  SHEET_LAYOUTS,
  type SheetLayout,
} from "@editor/constants/convertConstants";
import { useToolCloudStatus } from "@editor/hooks/useToolCloudStatus";
import { alert } from "@editor/components/toast";
import { detectFileExtension } from "@editor/utils/fileUtils";

/** Only the image and SVG endpoints can combine several uploads in one request. */
export const shouldProcessFilesSeparately = (
  selectedFiles: File[],
  parameters: ConvertParameters,
): boolean => {
  return (
    selectedFiles.length > 1 &&
    !(
      parameters.toExtension === "pdf" &&
      (isImageFormat(parameters.fromExtension) ||
        ["image", "svg"].includes(parameters.fromExtension)) &&
      parameters.imageOptions.combineImages
    )
  );
};

const parametersForFile = (
  parameters: ConvertParameters,
  file: File,
): ConvertParameters =>
  parameters.fromExtension === "any" && parameters.toExtension === "pdf"
    ? {
        ...parameters,
        fromExtension: detectFileExtension(file.name) || "any",
        isSmartDetection: false,
        smartDetectionType: "none",
      }
    : parameters;

// Static function that can be used by both the hook and automation executor
export const buildConvertFormData = (
  parameters: ConvertParameters,
  selectedFiles: File[],
): FormData => {
  const requestParameters =
    selectedFiles.length === 1
      ? parametersForFile(parameters, selectedFiles[0])
      : parameters;
  const formData = new FormData();
  const {
    fromExtension,
    toExtension,
    imageOptions,
    htmlOptions,
    emailOptions,
    pdfUaOptions,
    pdfxOptions,
    cbrOptions,
    pdfToCbrOptions,
    pdfToCsvOptions,
    pdfToExcelOptions,
    tableOptions,
    cbzOptions,
    cbzOutputOptions,
    ebookOptions,
    epubOptions,
  } = requestParameters;

  selectedFiles.forEach((file) => {
    if (fromExtension === "markdown") {
      // The Markdown endpoint rejects any file name that does not end in .md.
      const name = file.name.replace(/\.markdown$/i, ".md");
      formData.append("fileInput", file, name);
    } else {
      formData.append("fileInput", file);
    }
  });

  if (isImageFormat(toExtension)) {
    formData.append("imageFormat", toExtension);
    formData.append("colorType", imageOptions.colorType);
    formData.append("dpi", imageOptions.dpi.toString());
    formData.append("singleOrMultiple", imageOptions.singleOrMultiple);
  } else if (fromExtension === "pdf" && ["docx", "odt"].includes(toExtension)) {
    formData.append("outputFormat", toExtension);
  } else if (fromExtension === "pdf" && ["pptx", "odp"].includes(toExtension)) {
    formData.append("outputFormat", toExtension);
  } else if (fromExtension === "pdf" && ["txt", "rtf"].includes(toExtension)) {
    formData.append("outputFormat", toExtension);
  } else if (
    (isImageFormat(fromExtension) || fromExtension === "image") &&
    toExtension === "pdf"
  ) {
    formData.append("fitOption", imageOptions.fitOption);
    formData.append("colorType", imageOptions.colorType);
    formData.append("autoRotate", imageOptions.autoRotate.toString());
  } else if (fromExtension === "svg" && toExtension === "pdf") {
    formData.append(
      "combineIntoSinglePdf",
      imageOptions.combineImages.toString(),
    );
  } else if (
    (fromExtension === "html" || fromExtension === "zip") &&
    toExtension === "pdf"
  ) {
    formData.append("zoom", htmlOptions.zoomLevel.toString());
  } else if (
    (fromExtension === "eml" || fromExtension === "msg") &&
    toExtension === "pdf"
  ) {
    formData.append(
      "includeAttachments",
      emailOptions.includeAttachments.toString(),
    );
    formData.append(
      "maxAttachmentSizeMB",
      emailOptions.maxAttachmentSizeMB.toString(),
    );
    formData.append("downloadHtml", emailOptions.downloadHtml.toString());
    formData.append(
      "includeAllRecipients",
      emailOptions.includeAllRecipients.toString(),
    );
  } else if (fromExtension === "pdf" && toExtension === "pdfua") {
    formData.append("profile", pdfUaOptions.profile);
    formData.append("language", pdfUaOptions.language);
    formData.append("overrideLanguage", String(pdfUaOptions.overrideLanguage));
    formData.append("embedFonts", String(pdfUaOptions.embedFonts));
    // Sent only when set, so the backend can fall back to the first heading then the filename.
    if (pdfUaOptions.title.trim()) {
      formData.append("title", pdfUaOptions.title.trim());
    }
    if (pdfUaOptions.altText.trim()) {
      formData.append("altText", pdfUaOptions.altText.trim());
    }
  } else if (fromExtension === "pdf" && toExtension === "pdfx") {
    // Use PDF/A endpoint with PDF/X format parameter
    formData.append("outputFormat", pdfxOptions?.outputFormat || "pdfx");
  } else if (fromExtension === "pdf" && toExtension === "csv") {
    formData.append("pageNumbers", "all");
    formData.append("singleFile", String(pdfToCsvOptions.singleFile));
    formData.append("tableDetection", tableOptions.detection);
  } else if (fromExtension === "pdf" && toExtension === "xlsx") {
    formData.append("pageNumbers", "all");
    formData.append("tableDetection", tableOptions.detection);
    formData.append("sheetLayout", pdfToExcelOptions.sheetLayout);
  } else if (fromExtension === "cbr" && toExtension === "pdf") {
    formData.append("optimizeForEbook", cbrOptions.optimizeForEbook.toString());
  } else if (fromExtension === "pdf" && toExtension === "cbr") {
    formData.append("dpi", pdfToCbrOptions.dpi.toString());
  } else if (fromExtension === "cbz" && toExtension === "pdf") {
    formData.append(
      "optimizeForEbook",
      (cbzOptions?.optimizeForEbook ?? false).toString(),
    );
  } else if (fromExtension === "pdf" && toExtension === "cbz") {
    formData.append("dpi", (cbzOutputOptions?.dpi ?? 150).toString());
  } else if (
    ["epub", "mobi", "azw3", "fb2"].includes(fromExtension) &&
    toExtension === "pdf"
  ) {
    formData.append(
      "includeTableOfContents",
      (ebookOptions?.includeTableOfContents ?? false).toString(),
    );
    formData.append(
      "includePageNumbers",
      (ebookOptions?.includePageNumbers ?? false).toString(),
    );
    formData.append(
      "optimizeForEbook",
      (ebookOptions?.optimizeForEbook ?? false).toString(),
    );
  } else if (
    fromExtension === "pdf" &&
    ["epub", "azw3"].includes(toExtension)
  ) {
    formData.append(
      "detectChapters",
      (epubOptions?.detectChapters ?? true).toString(),
    );
    formData.append(
      "targetDevice",
      epubOptions?.targetDevice ?? "TABLET_PHONE_IMAGES",
    );
    formData.append("outputFormat", toExtension === "azw3" ? "AZW3" : "EPUB");
  }

  return formData;
};

// Static function that can be used by both the hook and automation executor
export const createFileFromResponse = (
  responseData: Blob,
  headers: Record<string, unknown>,
  originalFileName: string,
  targetExtension: string,
): File => {
  const [originalName] = splitFileName(originalFileName);

  // PDF/X and PDF/UA are PDF files
  if (["pdfx", "pdfua"].includes(targetExtension)) {
    targetExtension = "pdf";
  }

  const fallbackFilename = `${originalName}.${targetExtension}`;

  return createFileFromApiResponse(responseData, headers, fallbackFilename);
};

/**
 * PDF/UA alt text is keyed by an image's position in one document, so reusing it across files would
 * describe the wrong image - worse than no description, since the checker still passes. Dropped
 * rather than misapplied; the UI offers descriptions for a single file, this guards every caller.
 */
const withoutCrossFileAltText = (
  parameters: ConvertParameters,
  selectedFiles: File[],
): ConvertParameters =>
  selectedFiles.length > 1 && parameters.pdfUaOptions.altText
    ? {
        ...parameters,
        pdfUaOptions: { ...parameters.pdfUaOptions, altText: "" },
      }
    : parameters;

const rethrowWithServerReason = async (error: unknown): Promise<never> => {
  const reason = await serverErrorReason(error);
  if (reason && axios.isAxiosError(error)) {
    // Preserve HTTP status and payload for authentication and corrupt-file handling.
    error.message = reason;
  }
  throw error;
};

// 204 is how an endpoint says the file held nothing to convert, such as a PDF with no tables.
const isEmptyResponse = (response: { status: number; data: Blob }) =>
  response.status === 204 || response.data.size === 0;

/**
 * Keeps successful files after partial batch failures. If every file fails, rethrows the first
 * error with the server's reason while preserving its HTTP metadata. A file the endpoint finds
 * nothing to convert in comes back in skippedInputs, with no output and no error.
 */
export const convertProcessor = async (
  rawParameters: ConvertParameters,
  selectedFiles: File[],
  requestOptions: { suppressErrorToast?: boolean; signal?: AbortSignal } = {},
): Promise<CustomProcessorResult> => {
  const parameters = withoutCrossFileAltText(rawParameters, selectedFiles);
  const processedFiles: File[] = [];
  const succeededInputs: File[] = [];
  const skippedInputs: File[] = [];
  let firstFailure: unknown;

  const { toExtension } = parameters;
  let endpoint = getEndpointUrl(parameters.fromExtension, toExtension);

  if (!endpoint) {
    throw new Error("Unsupported conversion format");
  }
  // PDF to text and to RTF share a URL, so desktop routing needs the key itself.
  let requestConfig = {
    ...requestOptions,
    responseType: "blob" as const,
    endpointName: getEndpointName(parameters.fromExtension, toExtension),
  };

  const isSeparateProcessing = shouldProcessFilesSeparately(
    selectedFiles,
    parameters,
  );

  if (isSeparateProcessing || parameters.fromExtension === "any") {
    // Individual processing for complex cases (PDF→image, smart detection, etc.)
    for (const file of selectedFiles) {
      try {
        const fileParameters = parametersForFile(parameters, file);
        if (fileParameters.fromExtension === "pdf" && toExtension === "pdf") {
          processedFiles.push(file);
          succeededInputs.push(file);
          continue;
        }
        endpoint = getEndpointUrl(fileParameters.fromExtension, toExtension);
        requestConfig = {
          ...requestConfig,
          endpointName: getEndpointName(
            fileParameters.fromExtension,
            toExtension,
          ),
        };
        const formData = buildConvertFormData(parameters, [file]);
        const response = await apiClient
          .post(endpoint, formData, requestConfig)
          .catch(rethrowWithServerReason);

        if (isEmptyResponse(response)) {
          skippedInputs.push(file);
          continue;
        }

        const convertedFile = createFileFromResponse(
          response.data,
          response.headers,
          file.name,
          toExtension,
        );

        processedFiles.push(convertedFile);
        succeededInputs.push(file);
      } catch (error) {
        firstFailure ??= error;
        console.warn(`Failed to convert file ${file.name}:`, error);
      }
    }
    if (processedFiles.length === 0 && firstFailure !== undefined) {
      throw firstFailure;
    }
  } else {
    // Batch processing for simple cases (image→PDF combine)
    const formData = buildConvertFormData(parameters, selectedFiles);
    const response = await apiClient
      .post(endpoint, formData, requestConfig)
      .catch(rethrowWithServerReason);

    if (isEmptyResponse(response)) {
      return { files: [], succeededInputs: [], skippedInputs: selectedFiles };
    }

    const baseFilename =
      selectedFiles.length === 1 ? selectedFiles[0].name : "converted_files";

    const convertedFile = createFileFromResponse(
      response.data,
      response.headers,
      baseFilename,
      toExtension,
    );
    processedFiles.push(convertedFile);
    succeededInputs.push(...selectedFiles);
  }

  // When batch processing multiple files into one output (e.g., 3 images → 1 PDF),
  // mark all inputs as consumed even though there's only 1 output file
  const isCombiningMultiple = !isSeparateProcessing && selectedFiles.length > 1;

  return isCombiningMultiple
    ? { files: processedFiles, consumedAllInputs: true }
    : { files: processedFiles, succeededInputs, skippedInputs };
};

// Every backend endpoint the Convert tool may resolve to. Declaring the full set lets a stored
// convert step map back to this tool by endpoint membership (its from/to selectors are
// frontend-only, recovered from the step's bookkeeping params on deserialize).
export const CONVERT_AUTOMATION_ENDPOINTS: readonly ToolEndpoint[] = Array.from(
  new Set(Object.values(CONVERSION_ENDPOINTS)),
).filter(isToolEndpoint);

/**
 * The backend endpoint a conversion targets (PDF/X shares the PDF/A endpoint). Undefined until both
 * formats are chosen, or when the pair maps to no known endpoint. The single place the from/to ->
 * endpoint mapping lives, shared by the tool config's `endpoint` and the deserialize reader below.
 */
export const convertEndpointFor = (
  fromExtension: string,
  toExtension: string,
): ToolEndpoint | undefined => {
  if (!fromExtension || !toExtension) return undefined;
  const url = getEndpointUrl(fromExtension, toExtension);
  return url && isToolEndpoint(url) ? url : undefined;
};

/**
 * A convert step spans many backend endpoints, each with its own request model, so its body can't
 * be typed as a single generated model. It is built from the same buildConvertFormData the client
 * runner uses - the one source of truth for each conversion's fields - and cast at this boundary.
 * `fromExtension`/`toExtension` ride along as bookkeeping: the endpoints ignore them (they are
 * encoded in the path), but the chosen conversion can't be reconstructed from the body alone, so
 * they let deserialize recover it. See toolAutomation.serializeToolStep.
 */
export const convertToApiParams = (
  params: ConvertParameters,
): ToolApiParams[ToolEndpoint] => {
  const dummy = new File([], "input", { type: "application/octet-stream" });
  const formData = buildConvertFormData(params, [dummy]);
  const body: Record<string, string> = {
    fromExtension: params.fromExtension,
    toExtension: params.toExtension,
  };
  // Keep the scalar fields; the file part (fileInput) is fed separately by the engine.
  formData.forEach((value, key) => {
    if (typeof value === "string") body[key] = value;
  });
  return body;
};

/**
 * The fields a convert endpoint accepts - taken from its generated request model - but valued as the
 * strings a stored, form-shaped step actually holds. Keying off the model's `keyof` means a reader
 * can only read a field that endpoint really takes (a typo is a compile error). Values stay strings
 * because that is what a serialized step carries; and two of these models spell their enum *values*
 * for the backend rather than for the tool (colorType, fitOption), so values are validated against
 * the frontend's own sets (asEnum) rather than the model's.
 */
type ConvertStepBody<E extends ToolEndpoint> = Partial<
  Record<keyof ToolApiParams[E], string>
>;

/** Per-endpoint readers: each is handed exactly its endpoint's fields. */
type ConvertOptionReaders = {
  [E in ToolEndpoint]?: (
    body: ConvertStepBody<E>,
  ) => Partial<ConvertParameters>;
};

// The stored values are strings; these read one back into the typed shape ConvertParameters expects,
// validating an enum against its allowed set (asEnum) rather than blind-casting an arbitrary string.
const asFlag = (value: string | undefined): boolean => value === "true";
const asInt = (value: string | undefined, fallback: number): number =>
  value !== undefined && value !== "" ? Number(value) : fallback;
const asEnum = <T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T => (allowed.includes(value as T) ? (value as T) : fallback);

const asTableDetection = (value: string | undefined): TableDetection =>
  asEnum(
    value,
    TABLE_DETECTION_LEVELS,
    defaultParameters.tableOptions.detection,
  );

const asSheetLayout = (value: string | undefined): SheetLayout =>
  asEnum(value, SHEET_LAYOUTS, defaultParameters.pdfToExcelOptions.sheetLayout);

const COLOR_TYPE_VALUES = [
  COLOR_TYPES.COLOR,
  COLOR_TYPES.GRAYSCALE,
  COLOR_TYPES.BLACK_WHITE,
] as const;
const OUTPUT_OPTION_VALUES = [
  OUTPUT_OPTIONS.SINGLE,
  OUTPUT_OPTIONS.MULTIPLE,
] as const;
const FIT_OPTION_VALUES = [
  FIT_OPTIONS.FIT_PAGE,
  FIT_OPTIONS.MAINTAIN_ASPECT,
  FIT_OPTIONS.FILL_PAGE,
] as const;

/**
 * How each convert endpoint's stored options map back into the tool's parameter groups, keyed by the
 * endpoint the step targets. Only endpoints carrying configurable options appear; the rest are fully
 * described by their from/to pair. Convert only reaches `/api/v1/convert/pdf/pdfa` for PDF/X; its
 * PDF/A profiles belong to the Prepare for Archive tool. Groups a reader omits fall back to defaults via the
 * merge in deserializeToolStep.
 */
const CONVERT_OPTION_READERS: ConvertOptionReaders = {
  "/api/v1/convert/pdf/img": (body) => ({
    imageOptions: {
      ...defaultParameters.imageOptions,
      colorType: asEnum(
        body.colorType,
        COLOR_TYPE_VALUES,
        defaultParameters.imageOptions.colorType,
      ),
      dpi: asInt(body.dpi, defaultParameters.imageOptions.dpi),
      singleOrMultiple: asEnum(
        body.singleOrMultiple,
        OUTPUT_OPTION_VALUES,
        defaultParameters.imageOptions.singleOrMultiple,
      ),
    },
  }),
  "/api/v1/convert/img/pdf": (body) => ({
    imageOptions: {
      ...defaultParameters.imageOptions,
      fitOption: asEnum(
        body.fitOption,
        FIT_OPTION_VALUES,
        defaultParameters.imageOptions.fitOption,
      ),
      colorType: asEnum(
        body.colorType,
        COLOR_TYPE_VALUES,
        defaultParameters.imageOptions.colorType,
      ),
      autoRotate: asFlag(body.autoRotate),
    },
  }),
  "/api/v1/convert/svg/pdf": (body) => ({
    imageOptions: {
      ...defaultParameters.imageOptions,
      combineImages: asFlag(body.combineIntoSinglePdf),
    },
  }),
  "/api/v1/convert/html/pdf": (body) => ({
    htmlOptions: {
      zoomLevel: asInt(body.zoom, defaultParameters.htmlOptions.zoomLevel),
    },
  }),
  "/api/v1/convert/eml/pdf": (body) => ({
    emailOptions: {
      includeAttachments: asFlag(body.includeAttachments),
      maxAttachmentSizeMB: asInt(
        body.maxAttachmentSizeMB,
        defaultParameters.emailOptions.maxAttachmentSizeMB,
      ),
      downloadHtml: asFlag(body.downloadHtml),
      includeAllRecipients: asFlag(body.includeAllRecipients),
    },
  }),
  "/api/v1/convert/pdf/pdfa": (body) => ({
    pdfxOptions: {
      outputFormat:
        body.outputFormat ?? defaultParameters.pdfxOptions.outputFormat,
    },
  }),
  "/api/v1/convert/pdf/ua": (body) => ({
    pdfUaOptions: {
      profile: body.profile ?? defaultParameters.pdfUaOptions.profile,
      language: body.language ?? defaultParameters.pdfUaOptions.language,
      overrideLanguage: asFlag(body.overrideLanguage),
      title: body.title ?? defaultParameters.pdfUaOptions.title,
      // Absent means the step predates the field, and embedding is the conforming default.
      embedFonts:
        body.embedFonts !== undefined ? asFlag(body.embedFonts) : true,
      altText: body.altText ?? defaultParameters.pdfUaOptions.altText,
    },
  }),
  "/api/v1/convert/cbr/pdf": (body) => ({
    cbrOptions: { optimizeForEbook: asFlag(body.optimizeForEbook) },
  }),
  "/api/v1/convert/pdf/cbr": (body) => ({
    pdfToCbrOptions: {
      dpi: asInt(body.dpi, defaultParameters.pdfToCbrOptions.dpi),
    },
  }),
  "/api/v1/convert/pdf/csv": (body) => ({
    pdfToCsvOptions: { singleFile: asFlag(body.singleFile) },
    tableOptions: { detection: asTableDetection(body.tableDetection) },
  }),
  "/api/v1/convert/pdf/xlsx": (body) => ({
    tableOptions: { detection: asTableDetection(body.tableDetection) },
    pdfToExcelOptions: { sheetLayout: asSheetLayout(body.sheetLayout) },
  }),
  "/api/v1/convert/cbz/pdf": (body) => ({
    cbzOptions: { optimizeForEbook: asFlag(body.optimizeForEbook) },
  }),
  "/api/v1/convert/pdf/cbz": (body) => ({
    cbzOutputOptions: {
      dpi: asInt(body.dpi, defaultParameters.cbzOutputOptions.dpi),
    },
  }),
  "/api/v1/convert/ebook/pdf": (body) => ({
    ebookOptions: {
      includeTableOfContents: asFlag(body.includeTableOfContents),
      includePageNumbers: asFlag(body.includePageNumbers),
      optimizeForEbook: asFlag(body.optimizeForEbook),
    },
  }),
  "/api/v1/convert/pdf/epub": (body) => {
    const fallback = defaultParameters.epubOptions;
    return {
      epubOptions: {
        detectChapters:
          body.detectChapters !== undefined
            ? asFlag(body.detectChapters)
            : (fallback?.detectChapters ?? true),
        targetDevice:
          body.targetDevice ?? fallback?.targetDevice ?? "TABLET_PHONE_IMAGES",
        outputFormat: body.outputFormat ?? fallback?.outputFormat ?? "EPUB",
      },
    };
  },
};

/**
 * Rebuild the tool's UI parameters from a stored convert step: recover the conversion from the
 * `fromExtension`/`toExtension` bookkeeping, resolve the endpoint it targeted, then hand its stored
 * options to that endpoint's reader. Re-opening a saved step shows exactly what was configured (and
 * re-saving it doesn't reset options to defaults). The generated request models can't type this: a
 * stored value is always a string, and two convert models (colorType, fitOption) declare the backend
 * spelling rather than the value the tool sends today - so options are validated against the
 * frontend's own option sets instead.
 */
export const convertFromApiParams = (
  apiParams: ToolApiParams[ToolEndpoint],
): Partial<ConvertParameters> => {
  const body = apiParams as unknown as Record<string, string | undefined>;
  const fromExtension = body.fromExtension ?? "";
  const toExtension = body.toExtension ?? "";
  const endpoint = convertEndpointFor(fromExtension, toExtension);
  // Each reader reads only its own endpoint's fields; the runtime endpoint is just a string, so
  // readOptions is looked up per-endpoint (undefined when the pair has no reader).
  const readOptions = endpoint ? CONVERT_OPTION_READERS[endpoint] : undefined;
  return {
    fromExtension,
    toExtension,
    ...(readOptions ? readOptions(body) : {}),
  };
};

// Static configuration object
export const convertOperationConfig = defineCustomTool({
  validateParams: validateConvertParameters,
  customProcessor: convertProcessor, // Can't use callback version here
  operationType: "convert",
  defaultParameters,
  endpoint: (params: ConvertParameters): string | undefined =>
    convertEndpointFor(params.fromExtension, params.toExtension),
  // Routing set for a dynamic endpoint, so a stored convert step maps back to this tool.
  endpoints: CONVERT_AUTOMATION_ENDPOINTS,
  toApiParams: convertToApiParams,
  fromApiParams: convertFromApiParams,
});

export const useConvertOperation = (parameters?: ConvertParameters) => {
  const { t } = useTranslation();

  // Calculate current endpoint name for cloud detection
  const currentEndpointName = useMemo(() => {
    if (!parameters?.fromExtension || !parameters?.toExtension)
      return undefined;

    return getEndpointName(parameters.fromExtension, parameters.toExtension);
  }, [parameters?.fromExtension, parameters?.toExtension]);

  // Check if current conversion will use cloud
  const willUseCloud = useToolCloudStatus(currentEndpointName);

  const customConvertProcessor = useCallback(
    async (
      parameters: ConvertParameters,
      selectedFiles: File[],
    ): Promise<CustomProcessorResult> => {
      const result = await convertProcessor(parameters, selectedFiles);
      const skipped = result.skippedInputs ?? [];
      if (skipped.length > 0) {
        const files = skipped.map((file) => file.name).join(", ");
        alert({
          alertType: "warning",
          privateTitle: true,
          title:
            parameters.toExtension === "csv"
              ? t("convert.noTablesFound", "No tables found in {{files}}", {
                  files,
                })
              : t(
                  "convert.nothingToConvert",
                  "Nothing to convert in {{files}}",
                  {
                    files,
                  },
                ),
          body:
            parameters.toExtension === "csv"
              ? t(
                  "convert.noTablesFoundHint",
                  "Try Lenient table detection, or run OCR first if the pages are scanned.",
                )
              : undefined,
        });
      }
      return result;
    },
    [t],
  );

  const operation = useToolOperation<ConvertParameters>({
    ...convertOperationConfig,
    customProcessor: customConvertProcessor, // Use instance-specific processor for translation support
    getErrorMessage: (error) => {
      const err = error as {
        response?: { data?: unknown };
        message?: string;
      };
      if (err.response?.data && typeof err.response.data === "string") {
        return err.response.data;
      }
      if (err.message) {
        return err.message;
      }
      return t(
        "convert.errorConversion",
        "An error occurred while converting the file.",
      );
    },
  });

  // Override willUseCloud with our calculated value
  return {
    ...operation,
    willUseCloud,
  };
};
