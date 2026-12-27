import { queryOptions } from "@tanstack/react-query";
import apiClient from "@editor/services/apiClient";
import { qk } from "@editor/query/keys";
import { CONFIG_STALE_TIME } from "@editor/query/staleTime";
import { getAutoOcrLanguage } from "@editor/utils/languageMapping";

export const OCR_LANGUAGES_ENDPOINT = "/api/v1/ui-data/ocr-pdf";
export const OCR_LANGUAGE_CATALOG_ENDPOINT =
  "/api/v1/ui-data/ocr-pdf/languages";
/** The catalogue shares OCR's endpoint key, so the desktop app sends it where OCR runs. */
export const OCR_ENDPOINT_NAME = "ocr-pdf";

export interface InstallableOcrLanguage {
  code: string;
  sizeBytes: number;
  source: "DOWNLOAD" | "SYSTEM";
}

export interface OcrLanguageCatalog {
  installed: string[];
  installable: InstallableOcrLanguage[];
  canInstall: boolean;
}

/** The OCR language codes the server has installed, as `endpoint` lists them. */
export function ocrLanguagesQuery(endpoint: string = OCR_LANGUAGES_ENDPOINT) {
  return queryOptions({
    queryKey: qk.ocrLanguages(endpoint),
    queryFn: async () => {
      const { data } = await apiClient.get<{ languages: string[] }>(endpoint, {
        suppressErrorToast: true,
      });
      return data.languages;
    },
    staleTime: CONFIG_STALE_TIME,
  });
}

/** What the app's own OCR backend has and can add. Older servers lack the endpoint. */
export function ocrLanguageCatalogQuery() {
  return queryOptions({
    queryKey: qk.ocrLanguageCatalog(),
    queryFn: async () => {
      const { data } = await apiClient.get<OcrLanguageCatalog>(
        OCR_LANGUAGE_CATALOG_ENDPOINT,
        { suppressErrorToast: true, endpointName: OCR_ENDPOINT_NAME },
      );
      return data;
    },
    staleTime: CONFIG_STALE_TIME,
    retry: false,
  });
}

/** The installed OCR language matching the UI language, or undefined when the server lacks it. */
export function autoOcrLanguage(
  available: readonly string[],
  uiLanguage: string,
): string | undefined {
  return getAutoOcrLanguage(uiLanguage).find((code) =>
    available.includes(code),
  );
}
