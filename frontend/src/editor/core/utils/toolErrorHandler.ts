/**
 * Standardized error handling utilities for tool operations
 */

import axios from "axios";
import {
  normalizeAxiosErrorData,
  serverErrorReason,
} from "@editor/services/errorUtils";
import i18n from "i18next";

/** Signup gates are handled by the account modal and must not be reported as damaged files. */
export function isSignupRequiredError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const response = (
    error as { response?: { status?: number; data?: { error?: string } } }
  ).response;
  return response?.status === 401 && response.data?.error === "SIGNUP_REQUIRED";
}

/**
 * Default error extractor that follows the standard pattern.
 *
 * The desktop Tauri HTTP client tags its errors with `isAxiosError`, so
 * {@link axios.isAxiosError} recognises both real and Tauri-shaped errors.
 */
export const extractErrorMessage = (error: unknown): string => {
  if (
    axios.isAxiosError(error) &&
    typeof error.response?.data === "string" &&
    error.response.data.length > 0
  ) {
    return error.response.data;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return i18n.t(
    "error.requestFallback",
    "There was an error processing your request.",
  );
};

/**
 * The text to show under a tool's run button after a failed request. A tool's
 * own message wins; when that message is only the transport's (axios's "Request
 * failed with status code 400", or the raw response body), the server's
 * ProblemDetail reason replaces it.
 */
export async function resolveToolErrorMessage(
  error: unknown,
  getErrorMessage?: (error: unknown) => string | Promise<string>,
): Promise<string> {
  const message =
    (await getErrorMessage?.(error)) || extractErrorMessage(error);
  const transportText =
    (error instanceof Error && message === error.message) ||
    (axios.isAxiosError(error) && message === error.response?.data);
  if (!transportText) return message;
  const reason = await serverErrorReason(error);
  if (reason) return reason;
  // A proxy's HTML error page is no reason; the status line says more.
  if (/^\s*</.test(message) && error instanceof Error && error.message) {
    return error.message;
  }
  return message;
}

/**
 * Creates a standardized error handler for tool operations
 * @param fallbackMessage - Message to show when no specific error can be extracted
 * @returns Error handler function that follows the standard pattern
 */
export const createStandardErrorHandler = (fallbackMessage: string) => {
  return (error: unknown): string => {
    if (
      axios.isAxiosError(error) &&
      typeof error.response?.data === "string" &&
      error.response.data.length > 0
    ) {
      return error.response.data;
    }
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return fallbackMessage;
  };
};

/**
 * Parses a 422 response, extracts errored file IDs from the payload (JSON or UUID regex),
 * and marks them in the UI. Returns true if IDs were found and handled, false otherwise.
 */
export const handle422Error = async (
  error: unknown,
  markFileError: (fileId: string) => void,
): Promise<boolean> => {
  if (!axios.isAxiosError(error) || error.response?.status !== 422) {
    return false;
  }

  const payload = error.response?.data;
  let parsed: unknown = payload;

  if (typeof payload === "string") {
    try {
      parsed = JSON.parse(payload);
    } catch {
      parsed = payload;
    }
  } else if (payload && typeof (payload as Blob).text === "function") {
    const text = await (payload as Blob).text();
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  let ids: string[] | undefined = Array.isArray(
    (parsed as { errorFileIds?: unknown })?.errorFileIds,
  )
    ? (parsed as { errorFileIds: string[] }).errorFileIds
    : undefined;

  if (!ids && typeof parsed === "string") {
    const match = parsed.match(
      /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g,
    );
    if (match && match.length > 0) ids = Array.from(new Set(match));
  }

  if (ids && ids.length > 0) {
    for (const id of ids) {
      try {
        markFileError(id);
      } catch (_e) {
        void _e;
      }
    }
    return true;
  }

  return false;
};

/**
 * Handles password-related errors with status code checking
 * @param error - The error object from axios
 * @param incorrectPasswordMessage - Message to show for incorrect password (typically 500 status)
 * @param fallbackMessage - Message to show for other errors
 * @returns Error message string
 */
export const handlePasswordError = async (
  error: unknown,
  incorrectPasswordMessage: string,
  fallbackMessage: string,
): Promise<string> => {
  if (error instanceof Error && "code" in error && error.code === 4)
    return incorrectPasswordMessage;
  const axiosError = axios.isAxiosError(error) ? error : undefined;
  const status = axiosError?.response?.status;

  // Handle specific error cases with user-friendly messages
  // Backend returns 400 with PdfPasswordException for incorrect/missing PDF passwords
  if (status === 500) {
    return incorrectPasswordMessage;
  }
  if (status === 400) {
    const data = axiosError?.response?.data;
    // ProblemDetail JSON has type "/errors/pdf-password", blob needs parsing
    const isPasswordError = await (async () => {
      if (data instanceof Blob) {
        try {
          const text = await data.text();
          return text.includes("pdf-password") || text.includes("passworded");
        } catch {
          return false;
        }
      }
      const type = (data as { type?: string })?.type ?? "";
      return type.includes("pdf-password");
    })();
    if (isPasswordError) {
      return incorrectPasswordMessage;
    }
  }

  // For other errors, prefer the normalized response body (a blob is parsed to
  // text/JSON), else fall back to the error's own message.
  const normalizedData = await normalizeAxiosErrorData(
    axiosError?.response?.data,
  );
  if (typeof normalizedData === "string" && normalizedData.length > 0) {
    return normalizedData;
  }
  return extractErrorMessage(error) || fallbackMessage;
};
