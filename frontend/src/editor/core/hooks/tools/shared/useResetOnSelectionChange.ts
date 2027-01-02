import { useEffect, useRef } from "react";

/**
 * Calls `reset` when the selection (`selectionKey`) changes while there are
 * results, as useBaseTool does for a tool's own operation. The first change
 * after results arrive is skipped: that is the run's outputs being selected.
 * For a second operation in the same tool, which useBaseTool does not watch.
 */
export function useResetOnSelectionChange(
  selectionKey: string,
  hasResults: boolean,
  reset: () => void,
): void {
  const previous = useRef(selectionKey);
  const skipNext = useRef(false);
  const resetRef = useRef(reset);
  resetRef.current = reset;

  useEffect(() => {
    if (hasResults) skipNext.current = true;
  }, [hasResults]);

  useEffect(() => {
    if (selectionKey === previous.current) return;
    previous.current = selectionKey;
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    if (hasResults) resetRef.current();
  }, [selectionKey]);
}
