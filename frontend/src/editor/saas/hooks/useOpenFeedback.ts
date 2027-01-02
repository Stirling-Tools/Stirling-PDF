import { useSyncExternalStore } from "react";
import { useOpenFeedback as useOpenFeedbackPage } from "@editor-core/hooks/useOpenFeedback";
import {
  getUserbackInstance,
  subscribeUserbackInstance,
} from "@editor/components/feedback/userbackInstance";
import { useFeedbackReport } from "@editor/hooks/useFeedbackReport";

const USERBACK_TOKEN = import.meta.env.VITE_USERBACK_TOKEN;

/**
 * Opens the Userback form in place once it has loaded, and the feedback page
 * until then. Null when the build has no Userback token, which turns feedback off.
 */
export function useOpenFeedback(): (() => void) | null {
  const userback = useSyncExternalStore(
    subscribeUserbackInstance,
    getUserbackInstance,
  );
  const openFeedbackPage = useOpenFeedbackPage();
  const report = useFeedbackReport();
  if (!USERBACK_TOKEN) return null;
  if (!userback) return openFeedbackPage;
  return () => {
    userback.setData(report);
    userback.open();
  };
}
