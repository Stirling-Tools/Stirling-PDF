import { useAppConfig } from "@editor/contexts/AppConfigContext";
import type { FeedbackReport } from "@editor/utils/feedbackReport";

/** The details this build attaches to feedback, as of the current render. */
export function useFeedbackReport(): FeedbackReport {
  const { config } = useAppConfig();
  return { appVersion: __APP_VERSION__, serverVersion: config?.appVersion };
}
