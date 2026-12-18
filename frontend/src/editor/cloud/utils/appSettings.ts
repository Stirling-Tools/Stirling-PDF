// Programmatic entry into the settings page from outside the router (cloud
// modals, onboarding checklists, service callbacks).

import type { NavKey } from "@editor/components/shared/config/types";
import { navigateToSettings } from "@editor/utils/settingsNavigation";

export function openAppSettings(targetKey: NavKey) {
  try {
    navigateToSettings(targetKey);
  } catch (_e) {
    // no-op on SSR or test environments
  }
}
