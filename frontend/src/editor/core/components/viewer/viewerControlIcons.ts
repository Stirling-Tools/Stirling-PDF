import type { IconName } from "@editor/ui/Icon";

/**
 * Icons for viewer controls drawn by both the workbench bar and reading mode's
 * rail, which draws them before the viewer has mounted to register anything.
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
