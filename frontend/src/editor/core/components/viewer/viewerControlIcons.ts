import type { IconName } from "@editor/ui/Icon";

/**
 * Icons for the viewer controls that more than one surface draws: the
 * workbench bar registers them, and reading mode's rail draws them before the
 * viewer has mounted to register anything. One map keeps the two in step.
 */
export const VIEWER_CONTROL_ICONS = {
  "viewer-toggle-bookmarks": "bookmark",
  "viewer-toggle-comments": "message-square",
  "viewer-toggle-attachments": "paperclip",
  "viewer-toggle-layers": "layers",
  "viewer-toggle-sidebar": "list",
  "viewer-read-aloud": "volume-2",
} as const satisfies Record<string, IconName>;

export type ViewerControlId = keyof typeof VIEWER_CONTROL_ICONS;
