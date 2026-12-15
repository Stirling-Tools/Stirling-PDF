import { useEffect, useState } from "react";
import {
  Alert,
  Accordion,
  Group,
  Loader,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Session } from "@supabase/supabase-js";
import axios from "axios";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { startCompanySignIn } from "@editor/services/companySsoLogin";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { AuthShell } from "@editor/auth/ui/AuthShell";
import loginHeader from "@editor/assets/brand/modern-logo/LoginLightModeHeader.svg";
import "@editor/auth/ui/auth.css";
import { useTranslation } from "@editor/hooks/useTranslation";
import { absoluteWithBasePath, withBasePath } from "@editor/constants/app";
import { supabase } from "@editor/auth/supabase";
import { suspendWorkbenchSession } from "@editor/services/workbenchSession";
import { markRunLocationChosen } from "@editor/components/runLocation/runLocationChosen";
import {
  companyAuth,
  originalAuth,
  companySsoRequest,
  companySsoError,
  exchangeCompanyCode,
} from "@editor/services/companySso";

async function installCompanySession(company: Session) {
  const { error } = await supabase.auth.setSession(company);
  if (error) throw error;
  markRunLocationChosen();
  clearCompanyAttempt();
}

function clearCompanyAttempt() {
  for (const key of [
    "company-sso-session",
    "company-original-session",
    "company-sso-attempt",
    "company-sso-connection",
    "company-sso-setup",
  ])
    sessionStorage.removeItem(key);
}

/** A public route: normal app bootstrap must not provision a personal team during company sign-in. */
export default function CompanySso() {
  const { t } = useTranslation();
  const [connection, setConnection] = useState(
    new URLSearchParams(window.location.search).get("connection") ?? "",
  );
  const [email, setEmail] = useState("");
  const [workEmail, setWorkEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [original, setOriginal] = useState<Session | null>(null);
  const [company, setCompany] = useState<Session | null>(null);
  const [connect, setConnect] = useState(
    new URLSearchParams(window.location.search).get("connect") === "1",
  );
  const [setup] = useState(
    new URLSearchParams(window.location.search).get("setup") === "1",
  );
  const [busy, setBusy] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [completed, setCompleted] = useState<{
    active: boolean;
    teamName: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code");
      if (setup && !connection) {
        window.location.replace(withBasePath("/settings/identity"));
        return;
      }
      const { data: appData } = await supabase.auth.getSession();
      if (cancelled) return;
      const appSession = appData.session?.user.is_anonymous
        ? null
        : appData.session;
      setSignedIn(!!appSession);
      if (params.has("error"))
        throw new Error(
          t(
            "companySso.cancelled",
            "Company sign-in was cancelled or failed. Start again.",
          ),
        );
      if (code) {
        const { error: exchangeError } = await exchangeCompanyCode(
          code,
          params.get("proof"),
        );
        params.delete("code");
        window.history.replaceState(
          null,
          "",
          withBasePath(`/company-sso?${params.toString()}`),
        );
        if (exchangeError) throw exchangeError;
      }
      const [{ data: companyData }, { data: originalData }] = await Promise.all(
        [
          companyAuth.auth.getSession(),
          setup ? { data: { session: null } } : originalAuth.auth.getSession(),
        ],
      );
      if (cancelled) return;
      const attempt = sessionStorage.getItem("company-sso-attempt");
      const matches =
        attempt &&
        sessionStorage.getItem("company-sso-connection") === connection;
      if (setup) {
        const saml = companyData.session;
        if (
          !code ||
          params.has("proof") ||
          !matches ||
          sessionStorage.getItem("company-sso-setup") !== attempt ||
          !appSession ||
          !saml
        )
          throw new Error(
            t(
              "companySso.testFailed",
              "The SSO test could not finish. Return to settings and try again.",
            ),
          );
        await companySsoRequest("complete", saml.access_token, {
          attempt,
          originalAccessToken: appSession.access_token,
        });
        clearCompanyAttempt();
        window.location.replace(withBasePath("/settings/identity"));
        return;
      }
      setCompany(matches ? companyData.session : null);
      setOriginal(originalData.session ?? appSession);
    };
    void restore()
      .catch((e: unknown) => {
        if (!cancelled) setError(companySsoError(e));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
    // The callback code is single-use; changing form state must not exchange it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(companySsoError(e));
    } finally {
      setBusy(false);
    }
  }

  function cancelLinking() {
    // The server may have bound the attempt to the original account already.
    clearCompanyAttempt();
    const query = connection
      ? `?connection=${encodeURIComponent(connection)}`
      : "";
    window.location.replace(withBasePath(`/company-sso${query}`));
  }

  async function backToLogin() {
    if (signedIn) {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
      suspendWorkbenchSession();
    }
    clearCompanyAttempt();
    window.location.replace(withBasePath("/login"));
  }

  async function start() {
    let id = connection;
    if (!id) {
      const result = await companySsoRequest<{ connectionId: string }>(
        "discover",
        undefined,
        { email: workEmail },
      );
      id = result.connectionId;
      setConnection(id);
    }
    await startCompanySignIn(
      id,
      connect ? "connect" : "login",
      connect ? original?.access_token : undefined,
    );
  }

  async function finish() {
    if (!company) return;
    try {
      const result = await companySsoRequest<{
        active: boolean;
        teamName: string;
      }>("complete", company.access_token, {
        attempt: sessionStorage.getItem("company-sso-attempt"),
        originalAccessToken: connect ? original?.access_token : undefined,
      });
      sessionStorage.removeItem("company-sso-attempt");
      setCompleted(result);
    } catch (e) {
      if (axios.isAxiosError<{ code?: string }>(e)) {
        switch (e.response?.data.code) {
          case "ACCOUNT_CONNECTION_REQUIRED":
            setConnect(true);
            break;
          case "ATTEMPT_EXPIRED":
          case "SESSION_ALREADY_USED":
          case "WRONG_PROVIDER":
            sessionStorage.removeItem("company-sso-attempt");
            setCompany(null);
            break;
        }
      }
      throw e;
    }
  }

  if (setup) {
    if (!error) return <Loader role="status" />;
    return (
      <AuthShell size="medium">
        <Stack gap="md">
          <Alert role="alert" color="red">
            {error}
          </Alert>
          <Button as="a" href={withBasePath("/settings/identity")}>
            {t("companySso.testPassed", "Return to SSO settings")}
          </Button>
        </Stack>
      </AuthShell>
    );
  }

  const redirectTo = absoluteWithBasePath(
    `/company-sso?connection=${encodeURIComponent(connection)}&proof=original&connect=1`,
  );
  return (
    <AuthShell size={connect ? "wide" : "medium"}>
      <Stack gap="md">
        <Group justify="center">
          <img
            src={loginHeader}
            alt="Stirling PDF"
            className="auth-logo-header--light"
            style={{ height: "3.5rem" }}
          />
          <img
            src={withBasePath("/modern-logo/LoginDarkModeHeader.svg")}
            alt="Stirling PDF"
            className="auth-logo-header--dark"
            style={{ height: "3.5rem" }}
          />
        </Group>
        <Group justify="center" gap="xs" wrap="nowrap">
          <Title order={1} size="h3" fz={{ base: "lg", sm: "xl" }} ta="center">
            {t("companySso.title", "Company single sign-on")}
          </Title>
          <ToolInfoTooltip
            label={t(
              "companySso.explanation",
              "Use your company's sign-in to join its team. If you already have a Stirling account in this team, connect it to keep your role and data.",
            )}
          />
        </Group>
        {error && (
          <Alert role="alert" color="red">
            {error}
          </Alert>
        )}
        {notice && <Alert>{notice}</Alert>}
        {completed ? (
          <>
            <Title order={2} size="h4">
              {t("companySso.connected", "Your account is connected")}
            </Title>
            <Text fw={600}>{completed.teamName}</Text>
            <Button
              fullWidth
              fat
              loading={busy}
              onClick={() =>
                void run(async () => {
                  if (!company) return;
                  await installCompanySession(company);
                  window.location.assign(
                    withBasePath(completed.active ? "/" : "/settings/identity"),
                  );
                })
              }
            >
              {t("companySso.continue", "Continue")}
            </Button>
          </>
        ) : (
          <>
            {connect && (
              <Stack gap="sm">
                <Group gap="xs" wrap="nowrap">
                  <Title order={2} size="h4">
                    {t(
                      "companySso.originalTitle",
                      "Verify your existing account",
                    )}
                  </Title>
                  <ToolInfoTooltip
                    label={t(
                      "companySso.freshLogin",
                      "Use the sign-in method for your existing Stirling account. If asked to sign in again, use one of the options below.",
                    )}
                  />
                </Group>
                {original && (
                  <Text size="sm" c="dimmed">
                    {t(
                      "companySso.originalIdentity",
                      "Existing account: {{email}}",
                      { email: original.user.email },
                    )}
                  </Text>
                )}
                <Group grow>
                  {(["google", "github"] as const).map((provider) => (
                    <Button
                      key={provider}
                      variant="secondary"
                      fat
                      leftSection={<Icon name={provider} size={18} />}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const { error: loginError } =
                            await originalAuth.auth.signInWithOAuth({
                              provider,
                              options: { redirectTo },
                            });
                          if (loginError) throw loginError;
                        })
                      }
                    >
                      {provider === "google" ? "Google" : "GitHub"}
                    </Button>
                  ))}
                </Group>
                <TextInput
                  label={t("companySso.accountEmail", "Existing account email")}
                  type="email"
                  size="md"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.currentTarget.value);
                    setNotice("");
                    setOtp("");
                  }}
                />
                <PasswordInput
                  label={t("companySso.password", "Password")}
                  size="md"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                />
                <Button
                  variant="secondary"
                  fullWidth
                  fat
                  disabled={busy || !email || !password}
                  onClick={() =>
                    void run(async () => {
                      const { data, error: loginError } =
                        await originalAuth.auth.signInWithPassword({
                          email,
                          password,
                        });
                      if (loginError) throw loginError;
                      setPassword("");
                      setOriginal(data.session);
                    })
                  }
                >
                  {t("companySso.verifyPassword", "Verify existing account")}
                </Button>
                <Accordion variant="contained">
                  <Accordion.Item value="email-code">
                    <Accordion.Control>
                      {t(
                        "companySso.useEmailCode",
                        "Use an email verification code",
                      )}
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Stack gap="sm">
                        <Button
                          variant="tertiary"
                          disabled={busy || !email}
                          onClick={() =>
                            void run(async () => {
                              const { error: loginError } =
                                await originalAuth.auth.signInWithOtp({
                                  email,
                                  options: {
                                    shouldCreateUser: false,
                                    emailRedirectTo: redirectTo,
                                  },
                                });
                              if (loginError) throw loginError;
                              setNotice(
                                t(
                                  "companySso.emailSent",
                                  "Enter the verification code from your email below. Keep this tab open.",
                                ),
                              );
                            })
                          }
                        >
                          {t(
                            "companySso.emailCode",
                            "Email me a verification code",
                          )}
                        </Button>
                        {notice && (
                          <TextInput
                            label={t(
                              "companySso.code",
                              "Email verification code",
                            )}
                            value={otp}
                            onChange={(e) => setOtp(e.currentTarget.value)}
                            autoComplete="one-time-code"
                            inputMode="numeric"
                          />
                        )}
                        {notice && (
                          <Button
                            variant="secondary"
                            fullWidth
                            fat
                            disabled={busy || !email || !otp}
                            onClick={() =>
                              void run(async () => {
                                const { data, error: loginError } =
                                  await originalAuth.auth.verifyOtp({
                                    email,
                                    token: otp,
                                    type: "email",
                                  });
                                if (loginError) throw loginError;
                                setOtp("");
                                setOriginal(data.session);
                                setNotice("");
                              })
                            }
                          >
                            {t("companySso.verifyCode", "Verify code")}
                          </Button>
                        )}
                      </Stack>
                    </Accordion.Panel>
                  </Accordion.Item>
                </Accordion>
              </Stack>
            )}
            {!company && (
              <>
                {!connection && (
                  <TextInput
                    label={t("companySso.workEmail", "Work email")}
                    type="email"
                    size="md"
                    value={workEmail}
                    onChange={(e) => setWorkEmail(e.currentTarget.value)}
                  />
                )}
                <Button
                  fullWidth
                  fat
                  loading={busy}
                  disabled={connect && !original}
                  onClick={() => void run(start)}
                >
                  {t("companySso.signIn", "Continue with company SSO")}
                </Button>
              </>
            )}
            {company && (
              <>
                <Text size="sm" c="dimmed">
                  {t("companySso.signedInAs", "Company identity: {{email}}", {
                    email: company.user.email,
                  })}
                </Text>
                <Text size="sm" c="dimmed">
                  {t(
                    "companySso.managed",
                    "Your company manages membership. Team leaders can remove members; members cannot leave this team themselves.",
                  )}
                </Text>
                <Button
                  fullWidth
                  fat
                  loading={busy}
                  disabled={connect && !original}
                  onClick={() => void run(finish)}
                >
                  {connect
                    ? t(
                        "companySso.connectAccount",
                        "Connect my existing account",
                      )
                    : t("companySso.join", "Continue to my company team")}
                </Button>
              </>
            )}
            {company && !connect && (
              <Button
                variant="tertiary"
                fullWidth
                size="md"
                disabled={busy}
                onClick={() => setConnect(true)}
              >
                {t(
                  "companySso.existingAccount",
                  "Link an existing Stirling account",
                )}
              </Button>
            )}
            {connect && (
              <Button
                variant="tertiary"
                fullWidth
                size="md"
                disabled={busy}
                onClick={cancelLinking}
              >
                {t("companySso.cancelLinking", "Cancel linking")}
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() => void run(backToLogin)}
              variant="quiet"
              fullWidth
              size="md"
              leftSection={<Icon name="arrow-left" size={16} />}
            >
              {signedIn
                ? t("companySso.switchAccount", "Sign out and switch accounts")
                : t("companySso.backToLogin", "Back to sign in")}
            </Button>
          </>
        )}
      </Stack>
    </AuthShell>
  );
}
