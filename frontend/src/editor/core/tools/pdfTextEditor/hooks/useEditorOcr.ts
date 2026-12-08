import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import apiClient from "@editor/services/apiClient";
import { ensureBackendReady } from "@editor/services/backendReadinessGuard";
import { assertFilesNotBlocked } from "@editor/services/policyFileGuard";
import { useEndpointEnabled } from "@editor/hooks/useEndpointConfig";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { useCreditCheck } from "@editor/hooks/useCreditCheck";
import { useToolResources } from "@editor/hooks/tools/shared/useToolResources";
import {
  buildOCRFormData,
  ocrOperationConfig,
  ocrResponseHandler,
} from "@editor/hooks/tools/ocr/useOCROperation";
import { defaultParameters } from "@editor/hooks/tools/ocr/useOCRParameters";
import { getAutoOcrLanguage } from "@editor/utils/languageMapping";
import { extractErrorMessage } from "@editor/utils/toolErrorHandler";
import {
  garbledPages,
  turnedHalfway,
  turnedWithoutOcr,
  withoutUnreliableOcr,
} from "@editor/tools/pdfTextEditor/util/stripUnreliableOcr";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import {
  assertEditorOcrAllowed,
  getEditorOcrBlockedReason,
} from "@editor/tools/pdfTextEditor/util/ocrProtection";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import type { FileId } from "@editor/types/file";

const OCR_ENDPOINT =
  (typeof ocrOperationConfig.endpoint === "function"
    ? ocrOperationConfig.endpoint(defaultParameters)
    : ocrOperationConfig.endpoint) ?? undefined;

interface EditorOcrOptions {
  store: EditorStore;
  fileName: string | null;
  fileId: FileId | null;
  onComplete: (file: File, isCurrent: () => boolean) => Promise<void>;
}

function garbledIndexes(doc: EditorDocument): number[] {
  return Array.from({ length: doc.pageCount }, (_, i) => i).filter(
    (i) => doc.page(i).garbledOcr,
  );
}

// A page read wrongly may lie sideways or upside down, and a garbled one may be speckled.
function rereadOptions(garbled: number[], rereading: boolean): string[] {
  if (!rereading) return [];
  return garbled.length > 0 ? ["rotatePages", "clean"] : ["rotatePages"];
}

/** OCR the current editor bytes and only apply the result to the unchanged document. */
export function useEditorOcr({
  store,
  fileName,
  fileId,
  onComplete,
}: EditorOcrOptions) {
  const { t, i18n } = useTranslation();
  const { enabled } = useEndpointEnabled("ocr-pdf");
  usePdfAccess(fileId);
  const blockedReason = getEditorOcrBlockedReason(store.document, fileId, t);
  const { checkCredits } = useCreditCheck("ocr", OCR_ENDPOINT);
  const { extractZipFiles } = useToolResources();
  const [running, setRunning] = useState(false);
  const [stillGarbledIn, setStillGarbledIn] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const releaseLoadingRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      releaseLoadingRef.current?.();
      releaseLoadingRef.current = null;
      requestRef.current = null;
    };
  }, []);

  const runOcr = useCallback(
    async (languages?: string[]) => {
      const doc = store.document;
      if (
        !doc ||
        store.getState().loading ||
        requestRef.current ||
        !OCR_ENDPOINT ||
        enabled !== true
      )
        return;
      const token = store.currentLoadToken;
      const position = store.savedPosition();
      const ownsDocument = () =>
        store.isCurrentLoad(token) && store.document === doc;
      const isSameDocument = () =>
        mountedRef.current && requestRef.current === request && ownsDocument();
      const isCurrent = () =>
        isSameDocument() && store.savedPosition() === position;
      const request = new AbortController();
      requestRef.current = request;
      releaseLoadingRef.current = () => {
        if (ownsDocument()) store.setLoading(false);
      };
      setRunning(true);
      setStillGarbledIn(null);
      store.setLoading(true);
      store.setProgress({
        stage: t("pdfTextEditor.inspector.ocrRunning", "Recognizing text..."),
        current: 0,
        total: 0,
      });
      const unsubscribe = store.subscribe(() => {
        if (!isCurrent()) request.abort();
      });

      try {
        assertEditorOcrAllowed(doc, fileId, t);
        assertFilesNotBlocked([fileId ?? undefined]);
        const creditError = await checkCredits(OCR_ENDPOINT);
        if (!isCurrent()) return;
        if (creditError) throw new Error(creditError);
        if (!(await ensureBackendReady(OCR_ENDPOINT))) {
          throw new Error(
            t(
              "backendHealth.offline",
              "Embedded backend is offline. Please try again shortly.",
            ),
          );
        }
        if (!isCurrent()) return;
        const { data } = await apiClient.get<{ languages: string[] }>(
          "/api/v1/ui-data/ocr-pdf",
          { signal: request.signal },
        );
        if (!isCurrent()) return;
        const available = data.languages.filter(
          (language) => language !== "osd",
        );
        const chosen = languages?.filter((language) =>
          available.includes(language),
        );
        const language =
          getAutoOcrLanguage(i18n.language).find((candidate) =>
            available.includes(candidate),
          ) ?? (available.includes("eng") ? "eng" : available[0]);
        let readIn = chosen ?? [];
        if (readIn.length === 0 && language) readIn = [language];
        if (readIn.length === 0)
          throw new Error(
            t(
              "pdfTextEditor.inspector.ocrNoLanguages",
              "No OCR languages are installed on the server.",
            ),
          );
        const exported = await exportToBlob(doc);
        if (!isCurrent()) return;
        const blob = await withoutUnreliableOcr(doc, exported);
        if (!isCurrent()) return;
        const garbled = garbledIndexes(doc);
        const options = rereadOptions(garbled, blob !== exported);
        const recognise = async (pdf: Blob): Promise<File | null> => {
          const input = new File([pdf], fileName ?? "edited.pdf", {
            type: "application/pdf",
          });
          assertFilesNotBlocked([fileId ?? undefined]);
          assertEditorOcrAllowed(doc, fileId, t);
          const response = await apiClient.post<Blob>(
            OCR_ENDPOINT,
            buildOCRFormData(
              {
                ...defaultParameters,
                languages: readIn,
                additionalOptions: options,
              },
              input,
            ),
            { responseType: "blob", timeout: 0, signal: request.signal },
          );
          if (!isCurrent()) return null;
          const outputs = await ocrResponseHandler(
            response.data,
            [input],
            extractZipFiles,
          );
          if (!isCurrent()) return null;
          const pdfs = outputs.filter(
            (file) => file.type === "application/pdf",
          );
          if (pdfs.length !== 1 || pdfs[0].size === 0) {
            throw new Error(
              t(
                "pdfTextEditor.inspector.ocrInvalidResult",
                "OCR did not return a PDF. Please try again.",
              ),
            );
          }
          return pdfs[0];
        };
        let result = await recognise(blob);
        if (!result) return;
        let unfixed = garbled.length ? await garbledPages(result, garbled) : [];
        if (!isCurrent()) return;
        // Tesseract rarely trusts itself to flip a page, so still-garbled pages get one read upside down.
        if (unfixed.length > 0) {
          const turned = await recognise(
            await turnedWithoutOcr(result, unfixed),
          );
          if (!turned) return;
          const stillUnfixed = await garbledPages(turned, unfixed);
          if (!isCurrent()) return;
          if (stillUnfixed.length < unfixed.length) {
            const back = await turnedHalfway(turned, stillUnfixed);
            result = new File([back], turned.name, { type: "application/pdf" });
            unfixed = stillUnfixed;
          }
        }
        if (unfixed.length > 0) setStillGarbledIn(fileName);
        assertFilesNotBlocked([fileId ?? undefined]);
        assertEditorOcrAllowed(doc, fileId, t);
        await onComplete(result, isCurrent);
      } catch (error) {
        if (isSameDocument()) store.setError(extractErrorMessage(error));
      } finally {
        unsubscribe();
        if (isSameDocument()) {
          if (store.savedPosition() !== position)
            store.setError(
              t(
                "pdfTextEditor.inspector.ocrDocumentChanged",
                "The document changed while OCR was running. Run OCR again to include your latest changes.",
              ),
            );
          store.setLoading(false);
        }
        requestRef.current = null;
        releaseLoadingRef.current = null;
        if (mountedRef.current) setRunning(false);
      }
    },
    [
      store,
      enabled,
      fileId,
      fileName,
      checkCredits,
      i18n.language,
      extractZipFiles,
      onComplete,
      t,
    ],
  );

  return {
    runOcr,
    running,
    available: enabled,
    blockedReason,
    stillGarbledIn,
  };
}
