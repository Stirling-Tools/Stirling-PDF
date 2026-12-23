import { useTranslation } from "react-i18next";
import { useAuth } from "@editor/auth/UseSession";
import { preferenceShortcuts } from "@editor/components/shared/quickNav/preferenceShortcuts";
import type { QuickNavAccountShortcut } from "@editor/contexts/QuickNavHostContext";

/** SaaS: users, Usage & Billing and keys; a guest gets their own preferences. */
export function useAccountMenuShortcuts(): QuickNavAccountShortcut[] {
  const { t } = useTranslation();
  const { user, isAnonymous } = useAuth();

  if (!user || isAnonymous) {
    return preferenceShortcuts(t);
  }

  return [
    {
      id: "users",
      label: t("portal.nav.users", "Users"),
      icon: "users",
      to: "/settings/users",
    },
    {
      id: "billing",
      label: t("portal.nav.usage", "Usage & Billing"),
      icon: "credit-card",
      to: "/settings/billing",
    },
    {
      id: "api-keys",
      label: t("settings.developer.apiKeys", "API Keys"),
      icon: "key",
      to: "/settings/api-keys",
    },
  ];
}
