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
 * Focuses the run with `range` of its text selected. Focus repaints the run's
 * text, which drops the range, so it goes in again after that frame unless the
 * user has already typed or moved the caret.
 */
function editRange(el: HTMLElement, range: TextRange): void {
  const select = () => {
    if (document.activeElement !== el) return;
    const dom = plainDomRange(el, range);
    const selection = window.getSelection();
    if (!dom || !selection) return;
    selection.removeAllRanges();
    selection.addRange(dom);
  };
  el.focus({ preventScroll: true });
  select();
  // React repaints in a microtask, ahead of any key the user can press.
  queueMicrotask(select);
  const userActed = new AbortController();
  for (const type of ["keydown", "beforeinput", "pointerdown"]) {
    el.addEventListener(type, () => userActed.abort(), {
      once: true,
      signal: userActed.signal,
    });
  }
  requestAnimationFrame(() => {
    if (userActed.signal.aborted) return;
    userActed.abort();
    select();
  });
}
