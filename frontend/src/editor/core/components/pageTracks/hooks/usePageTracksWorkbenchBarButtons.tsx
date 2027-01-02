import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  useWorkbenchBarButtons,
  WorkbenchBarButtonWithAction,
} from "@editor/hooks/useWorkbenchBarButtons";
import { Icon } from "@editor/ui/Icon";
import { useFileActionTerminology } from "@editor/hooks/useFileActionTerminology";
import { useFileActionIcons } from "@editor/hooks/useFileActionIcons";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Tooltip } from "@editor/components/shared/Tooltip";
import styles from "@editor/components/pageTracks/PageTracks.module.css";
import { SelectedPagesLayout } from "@editor/components/pageTracks/buildTrackFile";
import {
  WrapPagesMenu,
  type ColumnCount,
} from "@editor/components/pageTracks/WrapPagesMenu";
import { DownloadSelectedPagesMenu } from "@editor/components/pageTracks/DownloadSelectedPagesMenu";
import { AutoCropMenu } from "@editor/components/pageTracks/AutoCropMenu";
import type { AutoCropOptions } from "@editor/services/autoCropService";
import {
  SelectByNumberPopover,
  SelectByNumberPopoverProps,
} from "@editor/components/pageTracks/SelectByNumberPopover";

export interface PageTracksBarParams {
  totalPages: number;
  selectedCount: number;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  saving: boolean;
  wrap: boolean;
  onToggleWrap: () => void;
  columns: ColumnCount;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Selects every page, or clears the selection when every page is selected. */
  onToggleSelectAll: () => void;
  /** Page-number selection across every track. */
  numberSelection: Pick<
    SelectByNumberPopoverProps,
    "pages" | "maxPages" | "selectedPageIds" | "onSelect"
  >;
  onRotate: (delta: number) => void;
  onDelete: () => void;
  onInsertBlankAfter: () => void;
  onSplitAfter: () => void;
  onDuplicate: () => void;
  onAutoCrop: () => void;
  autoCropping: boolean;
  autoCropOptions: AutoCropOptions;
  onAutoCropOptionsChange: (options: AutoCropOptions) => void;
  downloadingSelection: boolean;
  /** Downloads the selected pages without saving the edits. */
  onDownloadSelected: (layout: SelectedPagesLayout) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

export function usePageTracksWorkbenchBarButtons(params: PageTracksBarParams) {
  const {
    totalPages,
    selectedCount,
    canUndo,
    canRedo,
    isDirty,
    saving,
    wrap,
    onToggleWrap,
    columns,
    canZoomIn,
    canZoomOut,
    onZoomIn,
    onZoomOut,
    onToggleSelectAll,
    numberSelection,
    onRotate,
    onDelete,
    onInsertBlankAfter,
    onSplitAfter,
    onDuplicate,
    onAutoCrop,
    autoCropping,
    autoCropOptions,
    onAutoCropOptionsChange,
    downloadingSelection,
    onDownloadSelected,
    onUndo,
    onRedo,
    onSave,
  } = params;
  const { t } = useTranslation();
  const terminology = useFileActionTerminology();
  const fileActionIcons = useFileActionIcons();

  const labels = {
    wrap: t("pageTracks.wrap.label", "Wrap pages"),
    zoomIn: t("pageTracks.zoomIn", "Zoom in"),
    zoomOut: t("pageTracks.zoomOut", "Zoom out"),
    selectAll: t("workbenchBar.selectAll", "Select All"),
    deselectAll: t("workbenchBar.deselectAll", "Deselect All"),
    selectByNumber: t("workbenchBar.selectByNumber", "Select by Page Numbers"),
    rotateLeft: t(
      "pageTracks.rotateSelectedLeft",
      "Rotate selected pages left",
    ),
    rotateRight: t(
      "pageTracks.rotateSelectedRight",
      "Rotate selected pages right",
    ),
    deleteSelected: t("pageTracks.deleteSelected", "Delete selected pages"),
    duplicate: t("pageTracks.duplicateSelected", "Duplicate selected pages"),
    downloadSelected: terminology.downloadSelectedPages,
    downloadEachPage: terminology.downloadEachPage,
    downloadAsOneFile: terminology.downloadAsOneFile,
    insertBlankAfter: t(
      "pageTracks.insertBlankAfterSelected",
      "Insert blank pages after selected pages",
    ),
    splitAfter: t(
      "pageTracks.splitAfterSelected",
      "Split after selected pages",
    ),
    autoCrop: t("pageTracks.autoCrop.title", "Auto crop"),
    undo: t("pageTracks.undo", "Undo"),
    redo: t("pageTracks.redo", "Redo"),
    save: t("pageTracks.saveChanges", "Save changes to all files"),
  };

  const hasPages = totalPages > 0;
  const hasSelection = selectedCount > 0;
  const multipleSelected = selectedCount > 1;
  const allSelected = hasPages && selectedCount === totalPages;
  const selectAllLabel = allSelected ? labels.deselectAll : labels.selectAll;

  const buttons = useMemo<WorkbenchBarButtonWithAction[]>(
    () => [
      {
        id: "tracks-wrap",
        tooltip: labels.wrap,
        ariaLabel: labels.wrap,
        section: "top" as const,
        order: 5,
        visible: hasPages,
        active: wrap,
        onClick: onToggleWrap,
        render: ({ disabled, triggerAction }) => (
          <WrapPagesMenu
            wrap={wrap}
            onToggleWrap={triggerAction}
            columns={columns}
            disabled={disabled}
          />
        ),
      },
      {
        id: "tracks-zoom-out",
        icon: <Icon name="zoom-out" size="1.25rem" />,
        tooltip: labels.zoomOut,
        ariaLabel: labels.zoomOut,
        section: "top" as const,
        order: 6,
        disabled: !canZoomOut,
        visible: hasPages,
        onClick: onZoomOut,
      },
      {
        id: "tracks-zoom-in",
        icon: <Icon name="zoom-in" size="1.25rem" />,
        tooltip: labels.zoomIn,
        ariaLabel: labels.zoomIn,
        section: "top" as const,
        order: 7,
        disabled: !canZoomIn,
        visible: hasPages,
        onClick: onZoomIn,
      },
      {
        id: "tracks-select-all",
        icon: <Icon name="select-all" size="1.5rem" />,
        tooltip: selectAllLabel,
        ariaLabel: selectAllLabel,
        section: "top" as const,
        order: 10,
        visible: hasPages,
        active: allSelected,
        onClick: onToggleSelectAll,
      },
      {
        id: "tracks-select-by-number",
        tooltip: labels.selectByNumber,
        ariaLabel: labels.selectByNumber,
        section: "top" as const,
        order: 15,
        visible: hasPages,
        // The popover carries its own trigger, so the bar's click action and
        // tooltip wrapper are bypassed.
        render: () => (
          <SelectByNumberPopover
            label={labels.selectByNumber}
            iconSize="1.5rem"
            className="workbench-bar-action-icon"
            {...numberSelection}
          />
        ),
      },
      {
        id: "tracks-auto-crop",
        tooltip: labels.autoCrop,
        ariaLabel: labels.autoCrop,
        section: "top" as const,
        order: 20,
        visible: hasPages,
        // The menu carries its own trigger and opens on hover, so the bar's
        // click action and tooltip wrapper are bypassed.
        render: () => (
          <AutoCropMenu
            options={autoCropOptions}
            onOptionsChange={onAutoCropOptionsChange}
            selectedCount={selectedCount}
            running={autoCropping}
            onRun={onAutoCrop}
          />
        ),
      },
      {
        id: "tracks-rotate-left",
        icon: <Icon name="rotate-ccw" size="1.25rem" />,
        tooltip: labels.rotateLeft,
        ariaLabel: labels.rotateLeft,
        section: "middle" as const,
        order: 10,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: () => onRotate(-90),
      },
      {
        id: "tracks-rotate-right",
        icon: <Icon name="rotate-cw" size="1.25rem" />,
        tooltip: labels.rotateRight,
        ariaLabel: labels.rotateRight,
        section: "middle" as const,
        order: 20,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: () => onRotate(90),
      },
      {
        id: "tracks-insert-blank-after",
        icon: <Icon name="file-plus" size="1.25rem" />,
        tooltip: labels.insertBlankAfter,
        ariaLabel: labels.insertBlankAfter,
        section: "middle" as const,
        order: 25,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: onInsertBlankAfter,
      },
      {
        id: "tracks-split-after",
        icon: <Icon name="scissors" size="1.25rem" />,
        tooltip: labels.splitAfter,
        ariaLabel: labels.splitAfter,
        section: "middle" as const,
        order: 27,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: onSplitAfter,
      },
      {
        id: "tracks-duplicate-selected",
        icon: <Icon name="copy-plus" size="1.25rem" />,
        tooltip: labels.duplicate,
        ariaLabel: labels.duplicate,
        section: "middle" as const,
        order: 28,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: onDuplicate,
      },
      {
        id: "tracks-delete-selected",
        icon: <Icon name="trash" size="1.5rem" />,
        tooltip: labels.deleteSelected,
        ariaLabel: labels.deleteSelected,
        section: "middle" as const,
        order: 30,
        disabled: !hasSelection,
        visible: hasPages,
        onClick: onDelete,
      },
      {
        id: "tracks-download-selected",
        icon: <Icon name={fileActionIcons.download} size="1.25rem" />,
        tooltip: labels.downloadSelected,
        ariaLabel: labels.downloadSelected,
        section: "middle" as const,
        order: 29,
        disabled: !hasSelection || downloadingSelection,
        visible: hasPages,
        // One page has only one way to go out, so it skips the menu.
        onClick: () => onDownloadSelected("eachPage"),
        // A custom render bypasses the bar's click action and tooltip wrapper.
        render: multipleSelected
          ? ({ disabled }) => (
              <DownloadSelectedPagesMenu
                label={labels.downloadSelected}
                eachPageLabel={labels.downloadEachPage}
                oneFileLabel={labels.downloadAsOneFile}
                iconName={fileActionIcons.download}
                disabled={disabled}
                onDownload={onDownloadSelected}
              />
            )
          : undefined,
      },
      {
        id: "tracks-undo",
        icon: <Icon name="undo-2" size="1.25rem" />,
        tooltip: labels.undo,
        ariaLabel: labels.undo,
        section: "bottom" as const,
        order: 10,
        disabled: !canUndo,
        visible: hasPages,
        onClick: onUndo,
      },
      {
        id: "tracks-redo",
        icon: <Icon name="redo-2" size="1.25rem" />,
        tooltip: labels.redo,
        ariaLabel: labels.redo,
        section: "bottom" as const,
        order: 20,
        disabled: !canRedo,
        visible: hasPages,
        onClick: onRedo,
      },
      {
        id: "tracks-save",
        tooltip: labels.save,
        ariaLabel: labels.save,
        section: "bottom" as const,
        order: 30,
        disabled: !isDirty || saving,
        visible: hasPages,
        onClick: onSave,
        // Custom render for the unsaved-changes dot. A custom render also
        // bypasses the bar's own tooltip wrapper, hence the Tooltip here.
        render: ({ disabled, triggerAction }) => (
          <Tooltip content={labels.save} position="bottom" offset={6} arrow>
            <ActionIcon
              variant="quiet"
              hover={false}
              // The bar's own class carries the muted colour and 24px clamp the
              // default renderer would have applied.
              className={`workbench-bar-action-icon ${styles.saveButton}`}
              onClick={triggerAction}
              disabled={disabled}
              aria-label={labels.save}
            >
              <Icon name="save" size="1.5rem" />
              {isDirty && <span className={styles.unsavedDot} aria-hidden />}
            </ActionIcon>
          </Tooltip>
        ),
      },
    ],
    [
      labels.wrap,
      labels.zoomIn,
      labels.zoomOut,
      selectAllLabel,
      allSelected,
      labels.autoCrop,
      autoCropping,
      autoCropOptions,
      onAutoCropOptionsChange,
      selectedCount,
      onAutoCrop,
      labels.selectByNumber,
      labels.rotateLeft,
      labels.rotateRight,
      labels.deleteSelected,
      labels.duplicate,
      labels.downloadSelected,
      labels.downloadEachPage,
      labels.downloadAsOneFile,
      multipleSelected,
      fileActionIcons.download,
      labels.insertBlankAfter,
      labels.splitAfter,
      labels.undo,
      labels.redo,
      labels.save,
      hasPages,
      hasSelection,
      canUndo,
      canRedo,
      isDirty,
      saving,
      wrap,
      onToggleWrap,
      columns,
      canZoomIn,
      canZoomOut,
      onZoomIn,
      onZoomOut,
      onToggleSelectAll,
      numberSelection,
      onRotate,
      onDelete,
      onInsertBlankAfter,
      onSplitAfter,
      onDuplicate,
      downloadingSelection,
      onDownloadSelected,
      onUndo,
      onRedo,
      onSave,
    ],
  );

  useWorkbenchBarButtons(buttons);
}
