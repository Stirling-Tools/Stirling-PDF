import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import apiClient from "@editor/services/apiClient";
import { ensureBackendReady } from "@editor/services/backendReadinessGuard";
import { assertFilesNotBlocked } from "@editor/services/policyFileGuard";
import { useEndpointEnabled } from "@editor/hooks/useEndpointConfig";
import { usePdfAccess } from "@editor/hooks/usePdfAccess";
import { resolveToolErrorMessage } from "@editor/utils/toolErrorHandler";
import { exportToBlob } from "@editor/tools/pdfTextEditor/util/exportPdf";
import { detectSaveRisks } from "@editor/tools/pdfTextEditor/util/documentRisks";
import type {
  EditorStore,
  EditorViewState,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";
import type { FileId } from "@editor/types/file";

const EMBED_FONTS_ENDPOINT = "/api/v1/misc/embed-fonts";

interface Options {
  store: EditorStore;
  state: EditorViewState;
  sourceFileId: FileId | null;
  fileName: string | null;
  reviewing: boolean;
  /**
   * Writes the rewritten file back to the workbench and opens it in place of
   * the document sent. Resolves true once it is open.
   */
  onComplete: (file: File, isCurrent: () => boolean) => Promise<boolean>;
}

export interface FontEmbedding {
  /** Whether the open file can be sent; null while the endpoint lookup has not answered. */
  available: boolean | null;
  /**
   * Sends the open file and reopens the result, unsaved edits or not: the
   * caller saves first. Resolves false only when another file was opened
   * meanwhile; a failure shows in the editor, which keeps the document sent.
   */
  embed: () => Promise<boolean>;
}

/**
 * While reviewing, publishes whether the open file's fonts can be embedded for
 * the report, and answers the report's request by sending the file to the
 * server and reopening the result. That replaces the document and its undo
 * history, so it never runs over unsaved edits: they would be saved unasked.
 */
export function useReviewFontEmbeddingBridge({
  store,
  state,
  sourceFileId,
  fileName,
  reviewing,
  onComplete,
}: Options): FontEmbedding {
  const { t } = useTranslation();
  const { enabled, loading: endpointLoading } =
    useEndpointEnabled("embed-fonts");
  const access = usePdfAccess(sourceFileId);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const mountedRef = useRef(false);
  // Embedding holds the loading state itself, and the report shows it running.
  const ready =
    reviewing &&
    (running || !state.loading) &&
    state.hasDocument &&
    store.document !== null;
  const unsaved = state.dirty;
  const doc = store.document;
  // The server saves the whole file again, which breaks a signature that the
  // editor's own incremental save would keep valid.
  const signed = useMemo(
    () => doc !== null && detectSaveRisks(doc).signatures > 0,
    [doc],
  );
  const editable = enabled === true && !access?.encrypted && !signed;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const embed = useCallback(async (): Promise<boolean> => {
    const sent = store.document;
    if (!sent || runningRef.current) return false;
    const token = store.currentLoadToken;
    const position = store.savedPosition();
    const ownsDocument = () =>
      store.isCurrentLoad(token) && store.document === sent;
    const isCurrent = () =>
      mountedRef.current &&
      ownsDocument() &&
      store.savedPosition() === position;
    runningRef.current = true;
    setRunning(true);
    store.setLoading(true);
    store.setProgress({
      stage: t("pdfTextEditor.fonts.embedding", "Embedding fonts..."),
      current: 0,
      total: 0,
    });
    try {
      assertFilesNotBlocked([sourceFileId ?? undefined]);
      if (!(await ensureBackendReady(EMBED_FONTS_ENDPOINT))) {
        throw new Error(
          t(
            "backendHealth.offline",
            "Embedded backend is offline. Please try again shortly.",
          ),
        );
      }
      if (!isCurrent()) return false;
      const name = fileName?.trim() || "document.pdf";
      const form = new FormData();
      form.append(
        "fileInput",
        new File([await exportToBlob(sent)], name, { type: "application/pdf" }),
      );
      if (!isCurrent()) return false;
      const response = await apiClient.post<Blob>(EMBED_FONTS_ENDPOINT, form, {
        responseType: "blob",
        timeout: 0,
      });
      if (!isCurrent()) return false;
      return await onComplete(
        new File([response.data], name, { type: "application/pdf" }),
        isCurrent,
      );
    } catch (error) {
      const message = await resolveToolErrorMessage(error);
      if (!ownsDocument()) return false;
      store.setError(message);
      return true;
    } finally {
      // Once the result opens, its own load owns the loading state.
      if (ownsDocument()) store.setLoading(false);
      runningRef.current = false;
      if (mountedRef.current) setRunning(false);
    }
  }, [store, sourceFileId, fileName, onComplete, t]);

  useEffect(() => {
    if (!ready || !sourceFileId) return;
    const sync = () => {
      const { requested, open } = reviewFontEmbedding.get();
      // Before the endpoint lookup answers, the file is not editable only for
      // want of an answer: the request waits for it rather than being dropped.
      if (requested === sourceFileId && enabled !== null) {
        reviewFontEmbedding.set({ requested: null });
        if (editable && !unsaved && !running) {
          void embed();
          return;
        }
      }
      if (
        open?.fileId !== sourceFileId ||
        open.unsaved !== unsaved ||
        open.editable !== editable ||
        open.running !== running
      ) {
        reviewFontEmbedding.set({
          open: { fileId: sourceFileId, unsaved, editable, running },
        });
      }
    };
    sync();
    const unsubscribe = reviewFontEmbedding.subscribe(sync);
    return () => {
      unsubscribe();
      if (reviewFontEmbedding.get().open?.fileId === sourceFileId) {
        reviewFontEmbedding.set({ open: null });
      }
    };
  }, [ready, sourceFileId, unsaved, editable, enabled, running, embed]);

  // A lookup that failed has no answer coming: the endpoint reads as off.
  const available = enabled === null && endpointLoading ? null : editable;
  return useMemo(() => ({ available, embed }), [available, embed]);
}
