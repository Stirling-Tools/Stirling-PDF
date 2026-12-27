import { ReactNode, useEffect, useState } from "react";
import { Center, Loader, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { DesktopWelcomeFlow } from "@editor/components/DesktopWelcomeFlow";
import { SetupWizard } from "@editor/components/SetupWizard";
import { ONBOARDING_KEY } from "@editor/constants/onboardingKeys";
import { useSuppressQuickNavRail } from "@editor/contexts/QuickNavHostContext";
import { authService } from "@editor/services/authService";
import {
  ConnectionConfig,
  connectionModeService,
} from "@editor/services/connectionModeService";

/** Withholds the workbench and background file handlers until managed sign-in succeeds. */
export function DesktopAccessGate({
  children,
  onConfigLoaded,
}: {
  children: ReactNode;
  /** Reinitializes the parent after a failed startup config read is retried. */
  onConfigLoaded?: (config: ConnectionConfig) => void;
}) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<ConnectionConfig | null>(null);
  const [configError, setConfigError] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [revision, setRevision] = useState(0);
  const [authRevision, setAuthRevision] = useState(0);

  // The outer rail survives workbench unmounts, including logout.
  useSuppressQuickNavRail(
    configError ||
      !config ||
      (config.require_sign_in === true && (checking || !allowed)),
  );

  useEffect(
    () =>
      authService.subscribeToAuth((status) => {
        if (status === "unauthenticated") setAllowed(false);
        setAuthRevision((value) => value + 1);
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void connectionModeService
      .getCurrentConfig()
      .then((value) => {
        if (!cancelled) {
          setConfig(value);
          setConfigError(false);
          onConfigLoaded?.(value);
        }
      })
      .catch(() => {
        if (!cancelled) setConfigError(true);
      });
    const unsubscribe = connectionModeService.subscribeToModeChanges(
      (value) => {
        setAllowed(false);
        setConfig(value);
      },
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [revision, onConfigLoaded]);

  useEffect(() => {
    if (!config?.require_sign_in) return;
    let cancelled = false;
    let running = false;
    const check = async () => {
      const token = await authService.getAuthToken().catch(() => null);
      if (cancelled) return;
      if (!token || authService.isTokenExpiringSoon(token, 0))
        setAllowed(false);
      if (running) return;
      running = true;
      const valid = await authService.hasManagedSession().catch(() => false);
      const company = config.company_sso_connection;
      // Someone who already used the app needs the reason to sign in again, not a welcome.
      if (
        !valid &&
        company &&
        (await authService.accountReplacedByCompanySso(company))
      )
        localStorage.setItem(ONBOARDING_KEY, "true");
      if (!cancelled) {
        setAllowed(valid);
        setChecking(false);
      }
      running = false;
    };
    void check();
    const interval = window.setInterval(() => void check(), 15000);
    window.addEventListener("focus", check);
    window.addEventListener("jwt-available", check);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      window.removeEventListener("jwt-available", check);
    };
  }, [config, authRevision, revision]);

  if (configError)
    return (
      <Center h="100%">
        <Stack>
          <Text>
            {t(
              "setup.error.policyUnavailable",
              "Unable to load your organisation's sign-in settings.",
            )}
          </Text>
          <Button onClick={() => setRevision((value) => value + 1)}>
            {t("common.retry", "Retry")}
          </Button>
        </Stack>
      </Center>
    );
  if (!config || (config.require_sign_in && checking))
    return (
      <Center h="100%">
        <Loader />
      </Center>
    );
  if (config.require_sign_in && !allowed) {
    const onComplete = () => setRevision((value) => value + 1);
    return config.company_sso_connection ? (
      <DesktopWelcomeFlow
        needsSignIn
        managed
        skipWelcome={!!localStorage.getItem(ONBOARDING_KEY)}
        // Recorded before sign-in: this gate can admit the session and unmount the flow
        // before it completes, which would show the welcome again inside the app.
        onWelcomeSeen={() => localStorage.setItem(ONBOARDING_KEY, "true")}
        onComplete={onComplete}
      />
    ) : (
      <SetupWizard onComplete={onComplete} />
    );
  }
  return children;
}
