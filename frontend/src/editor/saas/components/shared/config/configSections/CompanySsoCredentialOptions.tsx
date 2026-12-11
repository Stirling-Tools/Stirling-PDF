import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Banner, Button, Skeleton } from "@editor/ui";
import { useAuth } from "@editor/auth/UseSession";
import { isUserAnonymous } from "@editor/auth/supabase";
import { useSaaSTeam } from "@editor/contexts/SaaSTeamContext";

/** Keeps credential-generating children unmounted until the team's sign-in policy is known. */
export function CompanySsoCredentialOptions({
  kind,
  children,
}: {
  kind: "apiKeys" | "mcp";
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const { currentTeam, loading, refreshTeams } = useSaaSTeam();
  if (authLoading || loading) {
    return (
      <div
        role="status"
        aria-label={t(
          "companySso.credentialsLoading",
          "Checking company access…",
        )}
      >
        <Skeleton shape="rect" height="5rem" />
      </div>
    );
  }
  if (user && isUserAnonymous(user)) return children;
  if (!user || !currentTeam) {
    return (
      <Banner
        tone="warning"
        description={t(
          "companySso.credentialsUnavailable",
          "We couldn't check your team's sign-in requirements. Try again.",
        )}
        action={
          <Button variant="secondary" onClick={() => void refreshTeams()}>
            {t("common.retry", "Retry")}
          </Button>
        }
      />
    );
  }
  if (!currentTeam.companySsoRequired) return children;
  return (
    <Banner
      title={
        kind === "apiKeys"
          ? t("companySso.apiKeysTitle", "Personal API keys are unavailable")
          : t("companySso.mcpTitle", "Company sign-in is required")
      }
      description={
        kind === "apiKeys"
          ? t(
              "companySso.apiKeysNotice",
              "Your company requires single sign-on. Personal API keys cannot be used for this account.",
            )
          : t(
              "companySso.mcpNotice",
              "Automatic sign-in from MCP clients is not available for this team yet. Contact Stirling support to discuss an integration.",
            )
      }
    />
  );
}
