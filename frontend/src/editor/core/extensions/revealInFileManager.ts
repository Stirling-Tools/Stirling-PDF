export interface RevealInFileManager {
  /** Names this OS's file manager, e.g. "Show in Finder". */
  label: string;
  /** Select the file or folder at this absolute path in the OS file manager.
   *  Reports its own failure, so callers need not catch. */
  reveal: (path: string) => void;
}

/** Null where there is no OS file manager to show a path in. */
export function useRevealInFileManager(): RevealInFileManager | null {
  return null;
}
