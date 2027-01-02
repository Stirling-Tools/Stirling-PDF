import { memo, type ReactNode } from "react";
import { Box, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import { Button } from "@editor/ui/Button";
import { Chip } from "@editor/ui/Chip";
import { ProgressBar } from "@editor/ui/ProgressBar";
import { Spinner } from "@editor/ui/Spinner";
import { useStirlingFileStub } from "@editor/contexts/FileContext";
import { useLazyThumbnail } from "@editor/hooks/useLazyThumbnail";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import type { FileId } from "@editor/types/file";
import { CreateNewPdfButton } from "@editor/components/createPdf/CreateNewPdfButton";
import { useToolbarController } from "@editor/tools/pdfTextEditor/hooks/useToolbarController";
import { useSelectionGeometry } from "@editor/tools/pdfTextEditor/hooks/useSelectionGeometry";
import { DocumentInspector } from "@editor/tools/pdfTextEditor/components/inspector/DocumentInspector";
import { EditorPanelTools } from "@editor/tools/pdfTextEditor/components/EditorPanelTools";
import { LanguagesInUse } from "@editor/tools/pdfTextEditor/components/inspector/languagesInUse";
import { SelectionInspector } from "@editor/tools/pdfTextEditor/components/inspector/SelectionInspector";
import { useSelectionNote } from "@editor/tools/pdfTextEditor/hooks/useSelectedFontNote";
import {
  ScanHint,
  type ScanHintProps,
} from "@editor/tools/pdfTextEditor/components/ScanHint";
import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import "@editor/tools/pdfTextEditor/components/EditorSidebar.css";
import { useScanFontMatch } from "@editor/tools/pdfTextEditor/hooks/useScanFontMatch";
import { ScanFontMatchModal } from "@editor/tools/pdfTextEditor/components/inspector/ScanFontMatchModal";
import type {
  EditorViewState,
  LoadProgress,
} from "@editor/tools/pdfTextEditor/store/EditorStore";
import type {
  GroupingMode,
  SelectionState,
  WidthMode,
} from "@editor/tools/pdfTextEditor/types";

export interface SidebarProps extends Omit<ScanHintProps, "pages"> {
  store: EditorStore;
  state: EditorViewState;
  selection: SelectionState;
  canGroup: boolean;
  canUngroup: boolean;
  onGroup: () => void;
  onUngroup: () => void;
  onSetGroupingMode: (mode: GroupingMode) => void;
  onSetWidthMode: (mode: WidthMode) => void;
  onSetShowRulers: (show: boolean) => void;
  /**
   * Desktop: the panel's head shows the insert tools, and the floating
   * selection bar carries everything about the selection, so the panel holds
   * only the document. Elsewhere the selection's details lead the panel.
   */
  desktop?: boolean;
  /** The workbench file being opened or edited, shown while it loads. */
  fileId?: FileId | null;
  fileName?: string | null;
}

/** The position and size fields' height: a heading and two rows of inputs. */
const NOTHING_SELECTED_HEIGHT = "5.77rem";

export const EditorSidebar = memo(function EditorSidebar({
  store,
  state,
  selection,
  canGroup,
  canUngroup,
  onGroup,
  onUngroup,
  onSetGroupingMode,
  onSetWidthMode,
  onSetShowRulers,
  onRunOcr,
  ocrRunning,
  ocrAvailable,
  ocrBlockedReason,
  onRemovePassword,
  desktop = false,
  fileId = null,
  fileName = null,
}: SidebarProps) {
  const controller = useToolbarController(store, state, selection);
  const hasSelection =
    selection.runIds.length > 0 ||
    selection.imageIds.length > 0 ||
    selection.shapeIds.length > 0 ||
    selection.annotationId !== null;

  if (!state.hasDocument) {
    return (
      <Box p="md" style={{ flex: 1, overflow: "auto" }}>
        <EmptySidebar
          fileId={fileId}
          fileName={fileName}
          progress={state.progress}
          loading={state.loading}
        />
      </Box>
    );
  }

  if (state.saving || state.reloading) {
    return (
      <Box p="md" style={{ flex: 1, overflow: "auto" }}>
        <OpeningCard
          fileId={fileId}
          fileName={fileName}
          progress={state.progress}
          saving={state.saving}
          live={false}
        />
      </Box>
    );
  }

  const scanHint = {
    pages: state.pages,
    onRunOcr,
    ocrRunning,
    ocrAvailable,
    ocrBlockedReason,
    onRemovePassword,
  };
  return (
    <Stack gap={0} data-testid="pdf-editor-sidebar-status">
      {desktop && (
        <Box
          // Sticky because the outer ScrollArea owns the scrolling, so the
          // insert tools must hold themselves in place.
          style={{
            position: "sticky",
            top: 0,
            zIndex: 2,
            background: "var(--c-bg-raised)",
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <EditorPanelTools store={store} state={state} />
        </Box>
      )}
      <LanguagesInUse.Provider value={state.languagesInUse}>
        <SelectionSlot
          desktop={desktop}
          hasSelection={hasSelection}
          scanHint={scanHint}
          store={store}
          state={state}
          selection={selection}
          controller={controller}
          canGroup={canGroup}
          canUngroup={canUngroup}
          onGroup={onGroup}
          onUngroup={onUngroup}
        />
        <DocumentInspector
          store={store}
          pages={state.pages}
          groupingMode={state.groupingMode}
          widthMode={state.widthMode}
          showRulers={state.showRulers}
          onSetGroupingMode={onSetGroupingMode}
          onSetWidthMode={onSetWidthMode}
          onSetShowRulers={onSetShowRulers}
        />
      </LanguagesInUse.Provider>
    </Stack>
  );
});

type SelectionPanelProps = Pick<
  SidebarProps,
  | "store"
  | "state"
  | "selection"
  | "canGroup"
  | "canUngroup"
  | "onGroup"
  | "onUngroup"
> & { controller: ReturnType<typeof useToolbarController> };

function SelectionSlot({
  desktop,
  hasSelection,
  scanHint,
  store,
  state,
  selection,
  controller,
  canGroup,
  canUngroup,
  onGroup,
  onUngroup,
}: SelectionPanelProps & {
  desktop: boolean;
  hasSelection: boolean;
  scanHint: ScanHintProps;
}) {
  if (desktop) {
    return (
      <div className="pdf-editor-panel-hint">
        <ScanHint {...scanHint} />
      </div>
    );
  }
  if (hasSelection) {
    return (
      <SelectionPanel
        store={store}
        state={state}
        selection={selection}
        controller={controller}
        canGroup={canGroup}
        canUngroup={canUngroup}
        onGroup={onGroup}
        onUngroup={onUngroup}
      />
    );
  }
  return <NothingSelected {...scanHint} />;
}

/** The selection's details where no floating bar carries them. */
function SelectionPanel({
  store,
  state,
  selection,
  controller,
  canGroup,
  canUngroup,
  onGroup,
  onUngroup,
}: SelectionPanelProps) {
  const geometry = useSelectionGeometry(store, state, selection);
  const fontNote = useSelectionNote(store, state, selection);
  const scanFontMatch = useScanFontMatch(store, state, selection);
  return (
    <>
      <SelectionInspector
        controller={controller}
        selection={selection}
        geometry={geometry}
        fontNote={fontNote}
        scanFontMatch={scanFontMatch}
        canGroup={canGroup}
        canUngroup={canUngroup}
        onGroup={onGroup}
        onUngroup={onUngroup}
      />
      {scanFontMatch && <ScanFontMatchModal match={scanFontMatch} />}
    </>
  );
}

/** A single quiet line where a selection's properties would go. */
function NothingSelected(props: ScanHintProps) {
  const { t } = useTranslation();
  return (
    <Box px="md" py="md" data-testid="pdf-editor-nothing-selected">
      {/* As tall as the position and size fields a selection brings, so
          picking something does not shift the settings below. */}
      <Stack
        align="center"
        justify="center"
        gap={4}
        px="md"
        style={{
          height: NOTHING_SELECTED_HEIGHT,
          border: "1px dashed var(--c-border)",
          borderRadius: "var(--mantine-radius-md)",
          textAlign: "center",
        }}
      >
        <Icon
          name="square-dashed"
          size={18}
          style={{ color: "var(--c-text-muted)" }}
        />
        <Text size="sm" fw={500}>
          {t("pdfTextEditor.inspector.nothingSelected", "Nothing selected")}
        </Text>
        <Text size="xs" c="dimmed">
          {t(
            "pdfTextEditor.inspector.nothingSelectedHint",
            "Click any text, image or shape on the page to edit it.",
          )}
        </Text>
      </Stack>
      <ScanHint {...props} />
    </Box>
  );
}

/**
 * Stands in for the inspector while another view (Active Files, say) covers
 * the pages: selection and document details would describe something the
 * user cannot see. The document and its edits stay loaded.
 */
export function EditorAwaySidebar({
  fileId,
  fileName,
  dirty,
  onReturn,
}: {
  fileId: FileId | null;
  fileName: string | null;
  dirty: boolean;
  onReturn: () => void;
}) {
  const { t } = useTranslation();
  const backLabel = t(
    "pdfTextEditor.sidebar.backToDocument",
    "Back to document",
  );
  return (
    <Box p="md" style={{ flex: 1, overflow: "auto" }}>
      <div
        className="pdf-editor-sidebar-card"
        data-testid="pdf-editor-sidebar-away"
      >
        <DocumentHead
          fileId={fileId}
          open={{ label: backLabel, onClick: onReturn }}
          title={
            fileName ?? t("pdfTextEditor.sidebar.awayUntitled", "Your document")
          }
          meta={
            dirty ? (
              <Chip accent="warning" size="xs">
                {t("pdfTextEditor.sidebar.unsaved", "Unsaved changes")}
              </Chip>
            ) : null
          }
        />
        <p className="pdf-editor-sidebar-card__copy">
          {dirty
            ? t(
                "pdfTextEditor.sidebar.awayHintUnsaved",
                "Editing paused while another view is open. Your changes are kept until you save or discard them.",
              )
            : t(
                "pdfTextEditor.sidebar.awayHint",
                "Editing paused while another view is open.",
              )}
        </p>
        <Button
          variant="primary"
          fullWidth
          onClick={onReturn}
          data-testid="pdf-editor-back-to-document"
        >
          {backLabel}
        </Button>
      </div>
    </Box>
  );
}

/** Thumbnail with the title and an optional status line beneath: the shared top of the sidebar's document cards. */
function DocumentHead({
  fileId,
  busy = false,
  open,
  title,
  meta,
}: {
  fileId: FileId | null;
  busy?: boolean;
  /** Makes the thumbnail a button, for when the document can be returned to. */
  open?: { label: string; onClick: () => void };
  title: string;
  meta: ReactNode;
}) {
  const thumbnail = fileId ? (
    <WorkbenchThumbnail fileId={fileId} busy={busy} />
  ) : (
    <Thumbnail busy={busy} />
  );
  return (
    <div className="pdf-editor-sidebar-card__head">
      {open ? (
        <button
          type="button"
          className="pdf-editor-sidebar-card__thumb-button"
          aria-label={open.label}
          onClick={open.onClick}
          data-testid="pdf-editor-thumbnail-back"
        >
          {thumbnail}
        </button>
      ) : (
        thumbnail
      )}
      <div className="pdf-editor-sidebar-card__heading">
        <span
          className={`pdf-editor-sidebar-card__title ${privateContentClassName}`}
          dir="auto"
        >
          {title}
        </span>
        <span className="pdf-editor-sidebar-card__meta" dir="auto">
          {meta}
        </span>
      </div>
    </div>
  );
}

/** The workbench file's first-page thumbnail, the same one the file list shows. */
function WorkbenchThumbnail({
  fileId,
  busy,
}: {
  fileId: FileId;
  busy: boolean;
}) {
  const { record } = useStirlingFileStub(fileId);
  const src = useLazyThumbnail(
    fileId,
    record?.size ?? 0,
    record?.thumbnailUrl,
    record?.processedFile?.isEncrypted,
  );
  return <Thumbnail src={src} busy={busy} />;
}

function Thumbnail({ src, busy }: { src?: string; busy: boolean }) {
  return (
    <span
      className={`pdf-editor-sidebar-card__thumb ${privateContentClassName}`}
      aria-hidden
    >
      {src ? <img src={src} alt="" /> : <Icon name="file-text" size={28} />}
      {busy && (
        <span className="pdf-editor-sidebar-card__thumb-busy">
          <Spinner size="lg" />
        </span>
      )}
    </span>
  );
}

function OpeningCard({
  fileId,
  fileName,
  progress,
  saving = false,
  live = true,
}: {
  fileId: FileId | null;
  fileName: string | null;
  progress: LoadProgress | null;
  saving?: boolean;
  /** False when the busy overlay already announces this progress. */
  live?: boolean;
}) {
  const { t } = useTranslation();
  // Page counts arrive only after the file is parsed; until then the bar
  // runs indeterminate rather than sitting at a misleading 0%.
  const pages = progress && progress.total > 0 ? progress : null;
  const label = saving
    ? t("pdfTextEditor.sidebar.saving", "Saving document...")
    : t("pdfTextEditor.sidebar.opening", "Opening document...");
  return (
    <div
      className="pdf-editor-sidebar-card"
      data-testid="pdf-editor-loading"
      data-saving={saving ? "true" : undefined}
      aria-live={live ? "polite" : "off"}
      aria-busy="true"
    >
      <DocumentHead
        fileId={fileId}
        busy
        title={fileName ?? label}
        meta={fileName ? label : null}
      />
      <div className="pdf-editor-sidebar-card__progress">
        {pages ? (
          <ProgressBar value={pages.current / pages.total} label={label} />
        ) : (
          <div
            className="pdf-editor-sidebar-card__indeterminate"
            role="progressbar"
            aria-label={label}
          />
        )}
        {pages && (
          <span className="pdf-editor-sidebar-card__caption" dir="auto">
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
    </div>
  );
}

function EmptySidebar({
  fileId,
  fileName,
  loading,
  progress,
}: {
  fileId: FileId | null;
  fileName: string | null;
  loading: boolean;
  progress: LoadProgress | null;
}) {
  const { t } = useTranslation();
  // A file is on its way in (often handed over from the viewer), so telling
  // the user to pick one would read as if the handover failed.
  if (loading)
    return (
      <OpeningCard fileId={fileId} fileName={fileName} progress={progress} />
    );
  return (
    <Stack gap="xs" data-testid="pdf-editor-sidebar-empty">
      <Text size="sm" fw={500}>
        {t("pdfTextEditor.sidebar.noFile", "No file loaded")}
      </Text>
      <Text size="xs" c="dimmed">
        {t(
          "pdfTextEditor.sidebar.noFileHint",
          "Pick a PDF from the Files panel on the left, or drop one in. The editor will open it automatically.",
        )}
      </Text>
      <CreateNewPdfButton />
    </Stack>
  );
}
