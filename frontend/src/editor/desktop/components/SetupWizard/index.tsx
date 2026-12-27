import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Stack, Text, Alert, Loader, Center } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { DesktopAuthLayout } from "@editor/components/SetupWizard/DesktopAuthLayout";
import { SaaSLoginScreen } from "@editor/components/SetupWizard/SaaSLoginScreen";
import { CompanySsoLoginScreen } from "@editor/components/SetupWizard/CompanySsoLoginScreen";
import { SaaSSignupScreen } from "@editor/components/SetupWizard/SaaSSignupScreen";
import { ServerSelectionScreen } from "@editor/components/SetupWizard/ServerSelectionScreen";
import { SelfHostedLoginScreen } from "@editor/components/SetupWizard/SelfHostedLoginScreen";
import {
  ServerConfig,
  SSOProviderConfig,
  connectionModeService,
} from "@editor/services/connectionModeService";
import {
  AuthServiceError,
  authService,
  UserInfo,
} from "@editor/services/authService";
import { tauriBackendService } from "@editor/services/tauriBackendService";
import { STIRLING_SAAS_URL } from "@editor/constants/connection";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "@editor/auth/ui/auth.css";
import { DisabledButtonWithTooltip } from "@editor/components/shared/DisabledButtonWithTooltip";

enum SetupStep {
  SaaSLogin,
  SaaSSignup,
  ServerSelection,
  SelfHostedLogin,
  CompanySso,
}

interface SetupWizardProps {
  onComplete: () => void;
  /** Omit the DesktopAuthLayout wrapper — use when rendering inside a modal */
  noLayout?: boolean;
  /** Called when the user dismisses the wizard (modal close button) */
  onClose?: () => void;
}

export const SetupWizard: React.FC<SetupWizardProps> = ({
  onComplete,
  noLayout = false,
  onClose,
}) => {
  const { t } = useTranslation();
  const [activeStep, setActiveStep] = useState<SetupStep>(SetupStep.SaaSLogin);
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>({
    url: STIRLING_SAAS_URL,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfHostedMfaCode, setSelfHostedMfaCode] = useState("");
  const [selfHostedMfaRequired, setSelfHostedMfaRequired] = useState(false);
  const [lockConnectionMode, setLockConnectionMode] = useState(false);
  const [requireSignIn, setRequireSignIn] = useState(false);
  const [cloudOnly, setCloudOnly] = useState(false);
  const [companySso, setCompanySso] = useState<string | null>(null);
  const [policyLoaded, setPolicyLoaded] = useState(false);
  const [policyError, setPolicyError] = useState(false);
  const [lockedServerUnreachable, setLockedServerUnreachable] = useState(false);
  const [lockedServerChecking, setLockedServerChecking] = useState(false);

  const handleSaaSLogin = async (username: string, password: string) => {
    if (!serverConfig) {
      setError(t("setup.error.noSaasServer", "No SaaS server configured"));
      return;
    }

    try {
      setLoading(true);
      setError(null);

      if (password) {
        await authService.login(serverConfig.url, username, password);
      }

      await connectionModeService.switchToSaaS(serverConfig.url);
      tauriBackendService.startBackend().catch(console.error);
      onComplete();
    } catch (err) {
      console.error("SaaS login failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : t("setup.error.saasLoginFailed", "SaaS login failed"),
      );
      setLoading(false);
    }
  };

  const handleSaaSLoginOAuth = async (_userInfo: UserInfo) => {
    if (!serverConfig) {
      setError(t("setup.error.noSaasServer", "No SaaS server configured"));
      return;
    }

    try {
      setLoading(true);
      setError(null);

      // OAuth already completed by authService.loginWithOAuth
      await connectionModeService.switchToSaaS(serverConfig.url);
      tauriBackendService.startBackend().catch(console.error);
      onComplete();
    } catch (err) {
      console.error("SaaS OAuth login completion failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : t(
              "setup.error.saasLoginIncomplete",
              "Failed to complete SaaS login",
            ),
      );
      setLoading(false);
    }
  };

  const handleLocalMode = async () => {
    try {
      setLoading(true);
      setError(null);
      // Save the server URL so it pre-fills on reconnect
      if (serverConfig?.url) {
        localStorage.setItem("server_url", serverConfig.url);
      }
      await connectionModeService.switchToLocal();
      tauriBackendService.startBackend().catch(console.error);
      onComplete();
    } catch (err) {
      console.error("Failed to continue in local mode:", err);
      setError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  };

  const handleSelfHostedClick = () => {
    if (lockConnectionMode || cloudOnly) {
      return;
    }
    setError(null);
    setActiveStep(SetupStep.ServerSelection);
  };

  const handleSwitchToSignup = () => {
    setError(null);
    setActiveStep(SetupStep.SaaSSignup);
  };

  const handleSwitchToLogin = () => {
    setError(null);
    setActiveStep(SetupStep.SaaSLogin);
  };

  const handleServerSelection = (config: ServerConfig) => {
    console.log("[SetupWizard] Server selected:", config);
    console.log("[SetupWizard] OAuth providers:", config.enabledOAuthProviders);
    console.log("[SetupWizard] Login method:", config.loginMethod);
    setServerConfig(config);
    setError(null);
    setSelfHostedMfaCode("");
    setSelfHostedMfaRequired(false);
    setActiveStep(SetupStep.SelfHostedLogin);
  };

  const handleSelfHostedLogin = async (username: string, password: string) => {
    console.log("[SetupWizard] 🔐 Starting self-hosted login");
    console.log(`[SetupWizard] Server: ${serverConfig?.url}`);
    console.log(`[SetupWizard] Username: ${username}`);

    if (!serverConfig) {
      console.error("[SetupWizard] ❌ No server configured");
      setError(t("setup.error.noServer", "No server configured"));
      return;
    }

    try {
      setLoading(true);
      setError(null);

      console.log("[SetupWizard] Step 1: Authenticating with server...");
      const trimmedMfa = selfHostedMfaCode.trim();
      const mfaCode = trimmedMfa ? trimmedMfa : undefined;
      await authService.login(serverConfig.url, username, password, mfaCode);
      console.log("[SetupWizard] ✅ Authentication successful");

      setSelfHostedMfaRequired(false);
      setSelfHostedMfaCode("");

      console.log("[SetupWizard] Step 2: Switching to self-hosted mode...");
      await connectionModeService.switchToSelfHosted(serverConfig);
      console.log("[SetupWizard] ✅ Switched to self-hosted mode");

      console.log("[SetupWizard] Step 3: Initializing external backend...");
      await tauriBackendService.initializeExternalBackend();
      console.log("[SetupWizard] ✅ External backend initialized");

      console.log("[SetupWizard] ✅ Setup complete, calling onComplete()");
      onComplete();
    } catch (err) {
      console.error("[SetupWizard] ❌ Self-hosted login failed:", err);
      let errorMessage = t(
        "setup.error.selfHostedLoginFailed",
        "Self-hosted login failed",
      );
      if (err instanceof AuthServiceError) {
        if (err.code === "mfa_required" || err.code === "invalid_mfa_code") {
          setSelfHostedMfaRequired(true);
        }
        errorMessage = err.message;
      } else if (err instanceof Error) {
        errorMessage = err.message;
      } else if (typeof err === "string") {
        errorMessage = err;
      }
      if (
        errorMessage.toLowerCase().includes("mfa_required") ||
        errorMessage.toLowerCase().includes("invalid_mfa_code")
      ) {
        setSelfHostedMfaRequired(true);
      }
      console.error("[SetupWizard] Error message:", errorMessage);
      setError(errorMessage);
      setLoading(false);
    }
  };

  const handleSelfHostedOAuthSuccess = async (_userInfo: UserInfo) => {
    console.log("[SetupWizard] 🔐 OAuth login successful, completing setup");
    console.log(`[SetupWizard] Server: ${serverConfig?.url}`);

    if (!serverConfig) {
      console.error("[SetupWizard] ❌ No server configured");
      setError(t("setup.error.noServer", "No server configured"));
      return;
    }

    try {
      setLoading(true);
      setError(null);

      console.log("[SetupWizard] Step 1: OAuth already completed");
      console.log("[SetupWizard] Step 2: Switching to self-hosted mode...");
      await connectionModeService.switchToSelfHosted(serverConfig);
      console.log("[SetupWizard] ✅ Switched to self-hosted mode");

      console.log("[SetupWizard] Step 3: Initializing external backend...");
      await tauriBackendService.initializeExternalBackend();
      console.log("[SetupWizard] ✅ External backend initialized");

      console.log("[SetupWizard] ✅ Setup complete, calling onComplete()");
      onComplete();
    } catch (err) {
      console.error(
        "[SetupWizard] ❌ Self-hosted OAuth login completion failed:",
        err,
      );
      const errorMessage =
        err instanceof Error
          ? err.message
          : t("setup.error.loginIncomplete", "Failed to complete login");
      console.error("[SetupWizard] Error message:", errorMessage);
      setError(errorMessage);
      setLoading(false);
    }
  };

  useEffect(() => {
    const handleDeepLink = async (url: string) => {
      if (!url) return;

      try {
        const parsed = new URL(url);

        // Supabase sends tokens in the URL hash
        const hash = parsed.hash.replace(/^#/, "");
        const params = new URLSearchParams(hash);
        const accessToken = params.get("access_token");
        const type = params.get("type") || parsed.searchParams.get("type");
        // Self-hosted SSO deep links are normally handled by authService.loginWithSelfHostedOAuth.
        // Fallback here only if no in-flight auth listener exists (e.g. renderer reload mid-flow).
        if (type === "sso" || type === "sso-selfhosted") {
          if (authService.isSelfHostedDeepLinkFlowActive()) {
            return;
          }

          const accessTokenFromHash = params.get("access_token");
          const accessTokenFromQuery = parsed.searchParams.get("access_token");
          const serverFromQuery = parsed.searchParams.get("server");
          const token = accessTokenFromHash || accessTokenFromQuery;
          const serverUrl =
            serverFromQuery || serverConfig?.url || STIRLING_SAAS_URL;
          if (!token || !serverUrl) {
            console.error(
              "[SetupWizard] Deep link missing token or server for SSO completion",
            );
            return;
          }

          await connectionModeService.assertSelfHostedAllowed(serverUrl);

          setLoading(true);
          setError(null);

          await authService.completeSelfHostedSession(serverUrl, token);
          await connectionModeService.switchToSelfHosted({ url: serverUrl });
          await tauriBackendService.initializeExternalBackend();
          onComplete();
          return;
        }

        if (
          !type ||
          (type !== "signup" && type !== "recovery" && type !== "magiclink")
        ) {
          return;
        }

        if (!accessToken) {
          console.error("[SetupWizard] Deep link missing access_token");
          return;
        }

        setLoading(true);
        setError(null);

        await authService.completeSupabaseSession(
          accessToken,
          serverConfig?.url || STIRLING_SAAS_URL,
        );
        await connectionModeService.switchToSaaS(
          serverConfig?.url || STIRLING_SAAS_URL,
        );
        tauriBackendService.startBackend().catch(console.error);
        onComplete();
      } catch (err) {
        console.error("[SetupWizard] Failed to handle deep link", err);
        setError(
          err instanceof Error
            ? err.message
            : t("setup.error.signupIncomplete", "Failed to complete signup"),
        );
        setLoading(false);
      }
    };

    let active = true;
    let unlisten: (() => void) | undefined;
    const handled = new Set<string>();

    const handleUniqueDeepLink = (url: string) => {
      if (!active || !url || handled.has(url)) return;
      handled.add(url);
      void handleDeepLink(url);
    };

    void listen<string>("deep-link", (event) => {
      handleUniqueDeepLink(event.payload);
    })
      .then((unsub) => {
        if (!active) {
          unsub();
          return;
        }
        unlisten = unsub;
        return invoke<string[]>("pop_pending_deep_links").then((urls) => {
          if (!active) {
            if (urls.length > 0) {
              void invoke("requeue_pending_deep_links", { urls }).catch(
                () => {},
              );
            }
            return;
          }
          urls.forEach(handleUniqueDeepLink);
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [onComplete, serverConfig?.url]);

  const handleBack = () => {
    if (lockConnectionMode) {
      return;
    }
    setError(null);
    if (activeStep === SetupStep.SelfHostedLogin) {
      setSelfHostedMfaCode("");
      setSelfHostedMfaRequired(false);
      setActiveStep(SetupStep.ServerSelection);
    } else if (activeStep === SetupStep.ServerSelection) {
      setActiveStep(SetupStep.SaaSLogin);
      setServerConfig({ url: STIRLING_SAAS_URL });
    } else if (
      activeStep === SetupStep.SaaSSignup ||
      activeStep === SetupStep.CompanySso
    ) {
      setActiveStep(SetupStep.SaaSLogin);
    }
  };

  const loadLockedConfig = useCallback(async () => {
    setPolicyError(false);
    const currentConfig = await connectionModeService
      .getCurrentConfig()
      .catch(() => null);
    if (!currentConfig) {
      setPolicyError(true);
      return;
    }
    setRequireSignIn(currentConfig.require_sign_in ?? false);
    setCloudOnly(currentConfig.cloud_only ?? false);
    setCompanySso(currentConfig.company_sso_connection ?? null);
    setPolicyLoaded(true);
    if (!currentConfig.lock_connection_mode) return;
    const serverUrl = currentConfig.server_config?.url;
    if (!serverUrl) return;

    setLockConnectionMode(true);
    setLockedServerUnreachable(false);
    setLockedServerChecking(true);

    const savedUrl = serverUrl.replace(/\/+$/, "");
    let updatedConfig: ServerConfig = {
      ...(currentConfig.server_config ?? { url: savedUrl }),
    };

    try {
      const response = await fetch(
        `${savedUrl}/api/v1/proprietary/ui-data/login`,
      );

      if (response.ok) {
        const data = await response.json();
        const enabledProviders: SSOProviderConfig[] = [];
        const providerEntries = Object.entries(data.providerList || {});

        providerEntries.forEach(([path, label]) => {
          const id = path.split("/").pop();
          if (id) {
            enabledProviders.push({
              id,
              path,
              label: typeof label === "string" ? label : undefined,
            });
          }
        });

        updatedConfig = {
          ...updatedConfig,
          enabledOAuthProviders:
            enabledProviders.length > 0 ? enabledProviders : undefined,
          loginMethod: data.loginMethod || "all",
        };

        setServerConfig(updatedConfig);
        setLockedServerChecking(false);
        setActiveStep(SetupStep.SelfHostedLogin);
      } else {
        // Server responded but with an error — still show login form
        updatedConfig = { ...updatedConfig, loginMethod: "all" };
        setServerConfig(updatedConfig);
        setLockedServerChecking(false);
        setActiveStep(SetupStep.SelfHostedLogin);
      }
    } catch (err) {
      // Network error — server is unreachable
      console.error("[SetupWizard] Server unreachable:", err);
      setServerConfig(updatedConfig);
      setLockedServerChecking(false);
      setLockedServerUnreachable(true);
      setActiveStep(SetupStep.SelfHostedLogin);
    }
  }, []);

  useEffect(() => {
    void loadLockedConfig();
  }, [loadLockedConfig]);

  if (policyError)
    return (
      <Center py="xl">
        <Stack>
          <Text>
            {t(
              "setup.error.policyUnavailable",
              "Unable to load your organisation's sign-in settings.",
            )}
          </Text>
          <Button onClick={() => void loadLockedConfig()}>
            {t("common.retry", "Retry")}
          </Button>
        </Stack>
      </Center>
    );

  if (!policyLoaded)
    return (
      <Center py="xl">
        <Loader />
      </Center>
    );

  const wizardContent = companySso ? (
    <CompanySsoLoginScreen
      connectionId={companySso}
      onSuccess={handleSaaSLoginOAuth}
      loading={loading}
      error={error}
    />
  ) : (
    <>
      {/* Step Content */}
      {!lockConnectionMode && activeStep === SetupStep.SaaSLogin && (
        <SaaSLoginScreen
          serverUrl={serverConfig?.url || STIRLING_SAAS_URL}
          onLogin={handleSaaSLogin}
          onOAuthSuccess={handleSaaSLoginOAuth}
          onCompanySsoClick={() => {
            setError(null);
            setActiveStep(SetupStep.CompanySso);
          }}
          onSelfHostedClick={cloudOnly ? undefined : handleSelfHostedClick}
          onSwitchToSignup={handleSwitchToSignup}
          onSkipSignIn={requireSignIn ? undefined : handleLocalMode}
          onClose={requireSignIn ? undefined : onClose}
          loading={loading}
          error={error}
        />
      )}

      {!lockConnectionMode && activeStep === SetupStep.CompanySso && (
        <CompanySsoLoginScreen
          onSuccess={handleSaaSLoginOAuth}
          loading={loading}
          error={error}
        />
      )}

      {!lockConnectionMode && activeStep === SetupStep.SaaSSignup && (
        <SaaSSignupScreen
          loading={loading}
          error={error}
          onLogin={handleSaaSLogin}
          onSwitchToLogin={handleSwitchToLogin}
        />
      )}

      {!lockConnectionMode &&
        !cloudOnly &&
        activeStep === SetupStep.ServerSelection && (
          <ServerSelectionScreen
            onSelect={handleServerSelection}
            loading={loading}
            error={error}
          />
        )}

      {lockConnectionMode && lockedServerChecking && (
        <Center py="xl">
          <Loader size="md" />
        </Center>
      )}

      {activeStep === SetupStep.SelfHostedLogin &&
        lockedServerUnreachable &&
        !lockedServerChecking && (
          <Stack gap="md" style={{ padding: "0.5rem 0" }}>
            <Alert
              color="orange"
              title={t(
                "setup.selfhosted.unreachable.title",
                "Cannot connect to server",
              )}
            >
              <Text size="sm">
                {t(
                  "setup.selfhosted.unreachable.message",
                  "Could not reach {{url}}. Check that the server is running and accessible.",
                  {
                    url: serverConfig?.url,
                  },
                )}
              </Text>
            </Alert>
            <Button
              fullWidth
              loading={loading}
              onClick={() => void loadLockedConfig()}
            >
              {t("setup.selfhosted.unreachable.retry", "Retry")}
            </Button>
            {lockConnectionMode ? (
              <DisabledButtonWithTooltip
                tooltip={t(
                  "setup.selfhosted.changeServerLocked",
                  "Your organisation has restricted this app to a specific server",
                )}
              >
                {t(
                  "setup.selfhosted.unreachable.changeServer",
                  "Connect to a different server",
                )}
              </DisabledButtonWithTooltip>
            ) : (
              <Button
                variant="secondary"
                fullWidth
                loading={loading}
                onClick={() => {
                  setLockedServerUnreachable(false);
                  setActiveStep(SetupStep.ServerSelection);
                }}
              >
                {t(
                  "setup.selfhosted.unreachable.changeServer",
                  "Connect to a different server",
                )}
              </Button>
            )}
            {!requireSignIn && (
              <Button
                variant="tertiary"
                accent="neutral"
                fullWidth
                onClick={handleLocalMode}
              >
                {t(
                  "setup.selfhosted.unreachable.continueOffline",
                  "Use local tools instead",
                )}
              </Button>
            )}
          </Stack>
        )}

      {activeStep === SetupStep.SelfHostedLogin &&
        !lockedServerUnreachable &&
        !lockedServerChecking && (
          <>
            <SelfHostedLoginScreen
              serverUrl={serverConfig?.url || ""}
              enabledOAuthProviders={serverConfig?.enabledOAuthProviders}
              loginMethod={serverConfig?.loginMethod}
              onLogin={handleSelfHostedLogin}
              onOAuthSuccess={handleSelfHostedOAuthSuccess}
              mfaCode={selfHostedMfaCode}
              setMfaCode={setSelfHostedMfaCode}
              requiresMfa={selfHostedMfaRequired}
              loading={loading}
              error={error}
            />
            {!requireSignIn && (
              <div
                className="navigation-link-container"
                style={{ marginTop: "1.5rem" }}
              >
                <Button
                  variant="tertiary"
                  onClick={handleLocalMode}
                  className="navigation-link-button"
                  disabled={loading}
                >
                  {t(
                    "setup.selfhosted.switchToLocal",
                    "Use local tools instead",
                  )}
                </Button>
              </div>
            )}
          </>
        )}

      {/* Back Button */}
      {!lockConnectionMode && activeStep > SetupStep.SaaSLogin && !loading && (
        <div
          className="navigation-link-container"
          style={{ marginTop: "1.5rem" }}
        >
          <Button
            variant="tertiary"
            onClick={handleBack}
            className="navigation-link-button"
          >
            {t("common.back", "Back")}
          </Button>
        </div>
      )}
    </>
  );

  if (noLayout) {
    return <div style={{ padding: "2rem" }}>{wizardContent}</div>;
  }

  return <DesktopAuthLayout>{wizardContent}</DesktopAuthLayout>;
};
