import type { EditorStore } from "@editor/tools/pdfTextEditor/store/EditorStore";
import type { TextRange } from "@editor/tools/pdfTextEditor/types";
import { plainDomRange } from "@editor/tools/pdfTextEditor/util/overlayPainter";

/** Frames to wait for the run's page to mount before leaving it selected only. */
const MOUNT_WAIT_FRAMES = 120;

export function runElement(runId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-testid="pdf-editor-run-${runId}"]`,
  );
}

/**
 * Focuses a run the store has just selected, with `range` of its text selected
 * so typing replaces it. Waits for the run to mount, and gives up if the
 * selection changes first. Returns a function that stops the wait.
 */
export function editRunWhenMounted(
  store: EditorStore,
  runId: string,
  range: TextRange,
): () => void {
  const chosen = store.selection.value;
  let frame = 0;
  let waited = 0;
  const focusWhenMounted = () => {
    // The user has moved on; their selection stands.
    if (store.selection.value !== chosen) return;
    const el = runElement(runId);
    if (el) editRange(el, range);
    else if (waited++ < MOUNT_WAIT_FRAMES) {
      frame = requestAnimationFrame(focusWhenMounted);
    }
  };
  focusWhenMounted();
  return () => cancelAnimationFrame(frame);
}

/**
 * Focuses the run, then selects `range` in it. Focus repaints the run's text,
 * which drops any range already in it, so the range goes in after that frame.
 */
function editRange(el: HTMLElement, range: TextRange): void {
  el.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    if (document.activeElement !== el) return;
    const dom = plainDomRange(el, range);
    const selection = window.getSelection();
    if (!dom || !selection) return;
    selection.removeAllRanges();
    selection.addRange(dom);
  });
}
