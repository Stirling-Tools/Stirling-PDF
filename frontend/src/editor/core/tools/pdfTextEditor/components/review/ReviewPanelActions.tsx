import { createPortal } from "react-dom";
import { Group } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { Button } from "@editor/ui/Button";
import { modShortcut } from "@editor/utils/hotkeys";
import { ToolIconButton } from "@editor/tools/pdfTextEditor/components/ToolIconButton";
import type { Controller } from "@editor/tools/pdfTextEditor/components/toolbar/toolbarShared";
import { useEditorSession } from "@editor/tools/pdfTextEditor/store/EditorSession";
import type { EditorViewState } from "@editor/tools/pdfTextEditor/store/EditorStore";
import {
  reviewActionsSlot,
  useReviewPanelSlot,
} from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";

/** Undo, redo and Save, pinned to the bottom of the accessibility tool panel. */
export function ReviewPanelActions({
  controller,
  state,
}: {
  controller: Controller;
  state: EditorViewState;
}) {
  const { t } = useTranslation();
  const session = useEditorSession();
  const slot = useReviewPanelSlot(reviewActionsSlot);
  if (!slot) return null;
  const ready = !!session && state.hasDocument;
  return createPortal(
    <>
      <Group gap={2} wrap="nowrap" style={{ marginInlineEnd: "0.75rem" }}>
        <ToolIconButton
          label={t("pdfTextEditor.toolbar.undo", "Undo")}
          icon="undo-2"
          onClick={controller.onUndo}
          testId="pdf-review-undo"
          disabled={!ready || !controller.canUndo}
          tooltip={t("pdfTextEditor.toolbar.undoTooltip", {
            defaultValue: "Undo ({{shortcut}})",
            shortcut: modShortcut("Z"),
          })}
        />
        <ToolIconButton
          label={t("pdfTextEditor.toolbar.redo", "Redo")}
          icon="redo-2"
          onClick={controller.onRedo}
          testId="pdf-review-redo"
          disabled={!ready || !controller.canRedo}
          tooltip={t("pdfTextEditor.toolbar.redoTooltip", {
            defaultValue: "Redo ({{shortcut}})",
            shortcut: modShortcut("Y"),
          })}
        />
      </Group>
      <Tooltip
        position="top"
        content={t("pdfTextEditor.saveTooltip", {
          defaultValue:
            "Apply changes to the file in your workspace ({{shortcut}})",
          shortcut: modShortcut("S"),
        })}
      >
        <Button
          className="a11y-actions__cta"
          // Live only once there is something to save, which is itself the
          // sign of unsaved edits. Disabled again only once saving has fully
          // settled, so the disabled state marks the end of the reload.
          disabled={!ready || (!state.dirty && !state.saving)}
          aria-busy={state.saving || undefined}
          onClick={() => session?.save()}
          data-testid="pdf-review-save"
        >
          {t("pdfTextEditor.save", "Save PDF")}
        </Button>
      </Tooltip>
      {/* Save coming alive is silent, so screen readers hear the change here. */}
      <span className="sr-only" role="status">
        {state.dirty ? t("pdfTextEditor.unsaved", "(unsaved)") : ""}
      </span>
    </>,
    slot,
  );
}
