import { useState } from "react";
import type { useToolbarController } from "@editor/tools/pdfTextEditor/hooks/useToolbarController";

export type Controller = ReturnType<typeof useToolbarController>;

export const NO_SHRINK = { flexShrink: 0 } as const;

/** Marks a menu opened from the selection bar, which portals outside the bar; the bar holds still while one has focus. */
export const SELECTION_BAR_MENU_ATTR = "data-selection-bar-menu";
export const selectionBarMenuProps = { [SELECTION_BAR_MENU_ATTR]: "" };

/**
 * Keeps a button's tooltip shut while its popover is open: the pointer still
 * rests on the button, and the tooltip would cover the popover's first control.
 */
export function usePopoverTooltip() {
  const [open, setOpen] = useState(false);
  return {
    popoverProps: {
      onOpen: () => setOpen(true),
      onClose: () => setOpen(false),
    },
    tooltipDisabled: open,
  };
}

export function ToolbarSeparator() {
  return (
    <span
      aria-hidden
      style={{
        ...NO_SHRINK,
        width: "0.0625rem",
        alignSelf: "stretch",
        margin: "0.25rem 0.125rem",
        background: "var(--c-border-subtle)",
      }}
    />
  );
}
