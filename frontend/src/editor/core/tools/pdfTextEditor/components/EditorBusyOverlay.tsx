import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Spinner } from "@editor/ui/Spinner";
import {
  useEditorState,
  useSharedEditorStore,
} from "@editor/tools/pdfTextEditor/hooks/useEditorStore";
import "@editor/tools/pdfTextEditor/components/EditorBusyOverlay.css";

/**
 * Floating status card over the workspace while a save (or a reload of the
 * open document) runs; it does not dim or disable the surrounding editor.
 */
export function EditorBusyOverlay() {
  const { t } = useTranslation();
  const store = useSharedEditorStore();
  const saving = useEditorState(store, (s) => s.saving);
  const reloading = useEditorState(store, (s) => s.reloading);
  const progress = useEditorState(store, (s) => s.progress);

  if (!saving && !reloading) return null;

  const label = saving
    ? t("pdfTextEditor.sidebar.saving", "Saving document...")
    : t("pdfTextEditor.sidebar.opening", "Opening document...");
  const pages = progress && progress.total > 0 ? progress : null;
  return createPortal(
    <div
      className="pdf-editor-busy-overlay"
      data-testid="pdf-editor-saving"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="pdf-editor-busy-card">
        <Spinner size="lg" />
        <span className="pdf-editor-busy-label" dir="auto">
          {label}
        </span>
        {pages && (
          <span className="pdf-editor-busy-caption" dir="auto">
            {pages.total === 1
              ? t(
                  "pdfTextEditor.sidebar.pageRead",
                  "{{current}} of {{total}} page read",
                  { current: pages.current, total: pages.total },
                )
              : t(
                  "pdfTextEditor.sidebar.pagesRead",
                  "{{current}} of {{total}} pages read",
                  { current: pages.current, total: pages.total },
                )}
          </span>
        )}
      </div>
    </div>,
    document.body,
  );
}
