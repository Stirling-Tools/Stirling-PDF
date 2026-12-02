/**
 * Wire shapes for the AI's on-screen actions and the workbench description sent with each
 * message. Must stay in sync with `engine/src/stirling/contracts/ui_actions.py` and the Java
 * `AiUiAction` / `AiWorkbenchState` models; every id here is a frontend id.
 */

export interface WorkbenchDescription {
  view: string;
  tool: string | null;
  files: Array<{ id: string; name: string; selected: boolean }>;
  library: Array<{
    id: string;
    name: string;
    /** Classification label display names, e.g. "Invoice". */
    labels: string[];
    /** Library sidebar categories the labels fall into, e.g. "Correspondence". */
    categories: string[];
    /** ISO 8601 date the file was added. */
    added?: string;
    inWorkbench: boolean;
  }>;
  tools: Array<{ id: string; name: string }>;
}

export interface OpenToolAction {
  type: "open_tool";
  /** Frontend tool id. */
  tool: string;
}

export interface LoadFilesAction {
  type: "load_files";
  /** Library file ids, resolved by the engine from the user's description. */
  fileIds: string[];
}

export type UiAction = OpenToolAction | LoadFilesAction;

export type UiActionStatus = "done" | "failed" | "skipped";

/** What one action did, for the chat to show under the reply. */
export interface UiActionReport {
  label: string;
  status: UiActionStatus;
}
