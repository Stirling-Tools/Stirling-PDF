import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Stack, Text, TextInput } from "@mantine/core";
import LoginHeader from "@editor/routes/login/LoginHeader";
import ErrorMessage from "@editor/auth/ui/ErrorMessage";
import { Button } from "@editor/ui/Button";
import { oauthCallbackPages } from "@editor/components/SetupWizard/oauthCallbackPages";
import {
  AuthServiceError,
  authService,
  type UserInfo,
} from "@editor/services/authService";
import { openExternal } from "@editor/platform/openExternal";
import { companySsoLinkConnection } from "@editor/utils/companySsoLink";
import { webPageUrl } from "@editor/utils/webPageUrl";
import "@editor/auth/ui/auth.css";

interface CompanySsoLoginScreenProps {
  /** The provisioned company. Without one, the user names their company by email or link. */
  connectionId?: string;
  onSuccess: (userInfo: UserInfo) => Promise<void>;
  loading: boolean;
  error: string | null;
}

/** Company SSO sign-in; the only one offered when an administrator provisioned a company link. */
export function CompanySsoLoginScreen({
  connectionId: provisioned,
  onSuccess,
  loading,
  error,
}: CompanySsoLoginScreenProps) {
  const { t } = useTranslation();
  const [company, setCompany] = useState("");
  const [connectionId, setConnectionId] = useState(provisioned ?? "");
  const [waiting, setWaiting] = useState(false);
  const waitingRef = useRef(false);
  const [needsLinking, setNeedsLinking] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  // Leaving the screen must not let an abandoned browser tab sign this device in later.
  useEffect(
    () => () => {
      if (waitingRef.current) void authService.cancelBrowserLogin();
    },
    [],
  );

  const signIn = async () => {
    setWaiting(true);
    waitingRef.current = true;
    setNeedsLinking(false);
    setSignInError(null);
    try {
      const id =
        provisioned ??
        companySsoLinkConnection(company) ??
        (await authService.discoverCompanySso(company.trim()));
      if (!waitingRef.current) return;
      setConnectionId(id);
      const { successHtml, errorHtml } = oauthCallbackPages(t);
      await onSuccess(
        await authService.loginWithCompanySso(id, successHtml, errorHtml),
      );
    } catch (e) {
      const code = e instanceof AuthServiceError ? e.code : undefined;
      if (code === "ACCOUNT_CONNECTION_REQUIRED") setNeedsLinking(true);
      else if (code !== "browser_login_cancelled")
        setSignInError(e instanceof Error ? e.message : String(e));
    } finally {
      waitingRef.current = false;
      setWaiting(false);
    }
  };

  // Linking verifies both accounts on the web app's company page. Opening it there keeps one
  // copy of that flow; the next desktop sign-in finds the accounts already linked.
  const openLinking = async () => {
    setSignInError(null);
    try {
      const page = webPageUrl(
        import.meta.env.VITE_SAAS_FRONTEND_URL,
        "company-sso",
      );
      await openExternal(
        `${page}?connection=${encodeURIComponent(connectionId)}`,
      );
    } catch {
      setSignInError(
        t(
          "setup.companySso.openFailed",
          "Could not open your browser to connect your account.",
        ),
      );
    }
  };

  return (
    <>
      <LoginHeader title={t("companySso.title", "Company single sign-on")} />
      <ErrorMessage error={signInError || error} />
      <Stack gap="md">
        {needsLinking && (
          <>
            <Text size="sm">
              {t(
                "setup.companySso.linkRequired",
                "Your work email already has a Stirling account. Connect it in your browser, then sign in here again.",
              )}
            </Text>
            <Button fullWidth onClick={() => void openLinking()}>
              {t("setup.companySso.link", "Connect account in browser")}
            </Button>
          </>
        )}
        {!provisioned && (
          <TextInput
            label={t(
              "setup.companySso.company",
              "Work email or company sign-in link",
            )}
            size="md"
            autoComplete="email"
            value={company}
            disabled={waiting || loading}
            onChange={(e) => {
              setCompany(e.currentTarget.value);
              setNeedsLinking(false);
              setSignInError(null);
            }}
          />
        )}
        {waiting ? (
          <>
            <Loader size="sm" mx="auto" />
            <Text size="sm" ta="center" role="status">
              {t(
                "setup.companySso.waiting",
                "Finish signing in with your browser.",
              )}
            </Text>
            <Button
              variant="tertiary"
              fullWidth
              onClick={() => {
                waitingRef.current = false;
                void authService.cancelBrowserLogin();
              }}
            >
              {t("cancel", "Cancel")}
            </Button>
          </>
        ) : (
          <Button
            variant={needsLinking ? "secondary" : "primary"}
            fullWidth
            loading={loading}
            disabled={!provisioned && !company.trim()}
            onClick={() => void signIn()}
          >
            {t("companySso.signIn", "Continue with company SSO")}
          </Button>
        )}
      </Stack>
    </>
  );
}
