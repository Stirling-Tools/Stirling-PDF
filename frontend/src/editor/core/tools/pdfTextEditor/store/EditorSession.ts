import type { Command } from "@editor/tools/pdfTextEditor/commands/Command";
import { useSyncExternalStore } from "react";
import type { PagePoint } from "@editor/tools/pdfTextEditor/store/contextMenu";

export interface EditorSession {
  fileName: string | null;
  save: () => void;
  download: () => void;
  /** Picks an image to insert: centred on `at` when given, else on the page in view. */
  pickImage: (at?: PagePoint) => void;
  /** Inserts an image file centred on `at`, then selects it. */
  insertImage: (file: File, at: PagePoint) => void;
  /** Brings a page on screen, mounted or not. */
  revealPage: (pageIndex: number) => void;
  /** Merges the selected runs into one paragraph. */
  mergeSelection: () => void;
  /** Splits the one selected paragraph back into a run per line. */
  ungroupSelection: () => void;
  /** Redraws the selected new text box in the font it starts in, `family`, embedding it first when it is not a standard font. A refused change leaves the text as it was, and warns only when the user picked the font (`familyPicked`). Settles once the change has been made or refused. `onRecorded` gets the undo step it recorded; it is not called when the change is refused, records nothing, or is overtaken by a later pick for the same text. */
  applyNewTextFont: (
    family: string,
    familyPicked: boolean,
    onRecorded: (step: Command) => void,
  ) => Promise<void>;
}

let current: EditorSession | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of Array.from(listeners)) listener();
}

export function setEditorSession(session: EditorSession): void {
  current = session;
  emit();
}

/**
 * Clears `session` if it is still the current one. An editor unmounting after
 * another has mounted (leaving the text editor for a review) must not clear the
 * newcomer's session.
 */
export function clearEditorSession(session: EditorSession): void {
  if (current !== session) return;
  current = null;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): EditorSession | null {
  return current;
}

/** The session as it stands, for event handlers outside React's render. */
export function currentEditorSession(): EditorSession | null {
  return current;
}

export function useEditorSession(): EditorSession | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
