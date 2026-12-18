import { useEffect } from "react";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { usePreferences } from "@editor/contexts/PreferencesContext";
import type { UserPreferences } from "@editor/services/preferencesService";

/**
 * Installs the server's preference defaults and admin-enforced preferences
 * once /app-config answers. Session-wide: the rail, Settings and the
 * Processor read these outside the editor's providers.
 */
export function ServerDefaultsSync() {
  const { config, configFromServer } = useAppConfig();
  const { updateServerDefaults } = usePreferences();

  useEffect(() => {
    // A stand-in (401 default, auth-page fallback, desktop startup config)
    // must not count as the server's answer. Installing it marks defaults as
    // loaded and the launch then locks in "tools".
    if (!config || !configFromServer) return;

    // Only known values. An absent or unexpected field must not clobber the
    // hardcoded default via an explicit `undefined` in the merge.
    const serverDefaults: Partial<UserPreferences> = {};
    if (
      config.defaultToolPanelMode === "sidebar" ||
      config.defaultToolPanelMode === "fullscreen"
    ) {
      serverDefaults.defaultToolPanelMode = config.defaultToolPanelMode;
    }
    if (
      config.defaultStartupView === "tools" ||
      config.defaultStartupView === "read" ||
      config.defaultStartupView === "automate"
    ) {
      serverDefaults.defaultStartupView = config.defaultStartupView;
    }

    // Admin policy, not a default: on means on for everyone, off leaves the
    // choice to each user.
    const enforced: Partial<UserPreferences> = {};
    if (config.defaultHideUnavailableTools === true) {
      enforced.hideUnavailableTools = true;
    }
    if (config.defaultHideUnavailableConversions === true) {
      enforced.hideUnavailableConversions = true;
    }

    updateServerDefaults(serverDefaults, enforced);
  }, [config, configFromServer, updateServerDefaults]);

  return null;
}
