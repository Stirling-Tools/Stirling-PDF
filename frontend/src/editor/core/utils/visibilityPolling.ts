/**
 * Starts a repeating timer that only runs while the document is visible.
 *
 * Hiding the document clears the timer instead of firing ticks that return
 * early, so a backgrounded window costs no wakeups. Becoming visible again
 * runs the callback immediately to catch up before restarting the interval.
 * Outside a DOM the timer always runs, since there is no visibility signal.
 *
 * Returns a stop function that clears the timer and removes its listener.
 */
export function startVisibleInterval(
  callback: () => void,
  intervalMs: number,
): () => void {
  if (typeof document === "undefined") {
    const timer = setInterval(callback, intervalMs);
    return () => clearInterval(timer);
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  const startTimer = () => {
    if (!stopped && timer === null) timer = setInterval(callback, intervalMs);
  };
  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible") {
      stopTimer();
      return;
    }
    if (stopped || timer !== null) return;
    try {
      callback();
    } finally {
      if (document.visibilityState === "visible") startTimer();
    }
  };

  if (document.visibilityState === "visible") startTimer();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    stopped = true;
    stopTimer();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
