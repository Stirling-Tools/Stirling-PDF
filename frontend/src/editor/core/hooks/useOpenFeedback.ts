import { useFeedbackReport } from "@editor/hooks/useFeedbackReport";
import { openExternal } from "@editor/platform/openExternal";
import { addFeedbackReport } from "@editor/utils/feedbackReport";

const FEEDBACK_URL = import.meta.env.VITE_FEEDBACK_URL;

/**
 * How this build takes someone to give feedback, or null when it has nowhere to
 * send them. Shadowed by builds that can collect feedback in the app itself.
 * Callers want `useFeedback`, which also honours the server's switch.
 */
export function useOpenFeedback(): (() => void) | null {
  const report = useFeedbackReport();
  if (!FEEDBACK_URL) return null;
  return () => {
    const page = new URL(FEEDBACK_URL, window.location.href).href;
    void openExternal(addFeedbackReport(page, report));
  };
}
