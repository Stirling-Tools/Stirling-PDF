/**
 * Wire shapes for the AI's on-screen actions and the workbench description sent with each
 * message. Must stay in sync with `engine/src/stirling/contracts/ui_actions.py` and the Java
 * `AiUiAction` / `AiWorkbenchState` models; every id here is a FileContext id.
 */

export interface WorkbenchFileDescription {
  id: string;
  name: string;
  selected: boolean;
  pageCount?: number;
}

export interface WorkbenchDescription {
  view: string;
  tool: string | null;
  files: WorkbenchFileDescription[];
  viewerFileId: string | null;
  viewerPage: number | null;
}

export interface OpenViewAction {
  type: "open_view";
  view: "viewer" | "pageEditor" | "fileEditor" | "myFiles";
}

export interface OpenToolAction {
  type: "open_tool";
  /** Backend operation path, e.g. `/api/v1/misc/compress-pdf`. */
  operation: string;
  fileIds: string[];
  /** Only the settings the AI chose, keyed by the operation's API parameter names. */
  parameters?: Record<string, unknown>;
}

export interface OpenHandOverToolAction {
  type: "open_hand_over_tool";
  /** Frontend tool id of a tool the user finishes by hand. */
  tool: string;
  fileIds: string[];
}

export interface SelectFilesAction {
  type: "select_files";
  fileIds: string[];
}

export interface GoToPageAction {
  type: "go_to_page";
  fileId: string;
  page: number;
}

export type UiAction =
  | OpenViewAction
  | OpenToolAction
  | OpenHandOverToolAction
  | SelectFilesAction
  | GoToPageAction;

export type UiActionStatus = "running" | "done" | "failed" | "skipped";

/** What one action did, for the chat to show under the reply. */
export interface UiActionReport {
  label: string;
  status: UiActionStatus;
}
