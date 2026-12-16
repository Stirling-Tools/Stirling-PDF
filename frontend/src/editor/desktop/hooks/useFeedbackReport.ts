import { useContext } from "react";
import { useLocation } from "react-router-dom";
import { APP_VERSION } from "@editor/constants/appVersion";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { NavigationStateContext } from "@editor/contexts/NavigationContext";
import { useSaasAppConfig } from "@editor/hooks/useSaasAppConfig";
import { useSaaSMode } from "@editor/hooks/useSaaSMode";
import { isPortalPath } from "@editor/routes/portalBasename";
import type { FeedbackReport } from "@editor/utils/feedbackReport";
import { useView } from "@processor/contexts/ViewContext";

/**
 * Adds the open tool and view, which the hosted feedback page cannot see.
 * Ids only, never the path: paths can carry file ids and share tokens.
 */
export function useFeedbackReport(): FeedbackReport {
  const { config } = useAppConfig();
  const cloudConfig = useSaasAppConfig();
  const isSaaSMode = useSaaSMode();
  const navigation = useContext(NavigationStateContext);
  const { activeView } = useView();
  const { pathname } = useLocation();

  const versions = {
    appVersion: APP_VERSION,
    serverVersion: (isSaaSMode ? cloudConfig : config)?.appVersion,
  };
  if (isPortalPath(pathname)) {
    return { ...versions, view: `processor:${activeView}` };
  }
  return {
    ...versions,
    tool: navigation?.selectedTool ?? undefined,
    view: navigation?.workbench,
  };
}
