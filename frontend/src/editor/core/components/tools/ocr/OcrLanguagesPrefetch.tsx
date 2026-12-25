import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@editor/auth/UseSession";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { useMultipleEndpointsEnabled } from "@editor/hooks/useEndpointConfig";
import { ocrLanguagesQuery } from "@editor/hooks/tools/ocr/ocrLanguages";

const OCR_ENDPOINTS = ["ocr-pdf"];

/**
 * Loads the server's OCR languages at app start, so an OCR step added in Automate gets its language
 * without waiting on the server. Waits for the server's own config and for sign-in, since before that
 * the request would only be refused. Renders nothing; staying mounted keeps the list in the cache.
 */
export function OcrLanguagesPrefetch() {
  const { config, configFromServer } = useAppConfig();
  const { user, loading } = useAuth();
  const signedIn = !config?.enableLogin || (!loading && user !== null);
  const { endpointStatus } = useMultipleEndpointsEnabled(OCR_ENDPOINTS);
  useQuery({
    ...ocrLanguagesQuery(),
    enabled: configFromServer && signedIn && endpointStatus["ocr-pdf"] === true,
  });
  return null;
}
