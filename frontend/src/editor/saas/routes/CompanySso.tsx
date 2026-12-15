import { useEffect, useState } from "react";
import {
  Alert,
  Accordion,
  Group,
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
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { AuthShell } from "@editor/auth/ui/AuthShell";
import loginHeader from "@editor/assets/brand/modern-logo/LoginLightModeHeader.svg";
import "@editor/auth/ui/auth.css";
import { useTranslation } from "@editor/hooks/useTranslation";
import { absoluteWithBasePath, withBasePath } from "@editor/constants/app";
import { supabase } from "@editor/auth/supabase";
import { markRunLocationChosen } from "@editor/components/runLocation/runLocationChosen";
import {
  companyAuth,
  originalAuth,
  companySsoRequest,
  companySsoError,
  exchangeCompanyCode,
} from "@editor/services/companySso";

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
  const [verifiedForSetup, setVerifiedForSetup] = useState(false);
  const [company, setCompany] = useState<Session | null>(null);
  const [connect, setConnect] = useState(
    new URLSearchParams(window.location.search).get("connect") === "1",
  );
  const [setup] = useState(
    new URLSearchParams(window.location.search).get("setup") === "1",
  );
  const [busy, setBusy] = useState(true);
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
      const [{ data: companyData }, { data: originalData }, { data: appData }] =
        await Promise.all([
          companyAuth.auth.getSession(),
          originalAuth.auth.getSession(),
          supabase.auth.getSession(),
        ]);
      if (!cancelled) {
        setCompany(
          sessionStorage.getItem("company-sso-attempt") &&
            sessionStorage.getItem("company-sso-connection") === connection
            ? companyData.session
            : null,
        );
        setOriginal(
          originalData.session ??
            (appData.session?.user.is_anonymous ? null : appData.session),
        );
        setVerifiedForSetup(
          !!(
            code &&
            params.get("proof") === "original" &&
            originalData.session
          ),
        );
      }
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
    const data = await companySsoRequest<{
      attempt: string;
      providerId: string;
      teamName: string;
    }>("start", connect ? original?.access_token : undefined, {
      connectionId: id,
    });
    sessionStorage.setItem("company-sso-attempt", data.attempt);
    sessionStorage.setItem("company-sso-connection", id);
    const { data: result, error: signInError } =
      await companyAuth.auth.signInWithSSO({
        providerId: data.providerId,
        options: {
          skipBrowserRedirect: true,
          redirectTo: absoluteWithBasePath(
            `/company-sso?connection=${encodeURIComponent(id)}${connect ? "&connect=1" : ""}`,
          ),
        },
      });
    if (signInError) throw signInError;
    if (result?.url) window.location.assign(result.url);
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
      if (
        axios.isAxiosError<{ code?: string }>(e) &&
        e.response?.data.code === "ACCOUNT_CONNECTION_REQUIRED"
      )
        setConnect(true);
      throw e;
    }
  }

  const redirectTo = absoluteWithBasePath(
    `/company-sso?connection=${encodeURIComponent(connection)}&proof=original&connect=1${setup ? "&setup=1" : ""}`,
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
            {!completed.active && (
              <Stack gap="xs">
                {[
                  t("companySso.testSignIn", "SAML sign-in verified"),
                  t("companySso.testIdentity", "Company identity received"),
                  company?.user.email &&
                    t("companySso.testEmail", "Email address received"),
                  t("companySso.testLeader", "Team leader verified"),
                ].map(
                  (check) =>
                    check && (
                      <Group key={check} gap="xs" wrap="nowrap">
                        <Icon
                          name="circle-check"
                          size={16}
                          style={{ color: "var(--c-success)" }}
                        />
                        <Text size="sm">{check}</Text>
                      </Group>
                    ),
                )}
                {!company?.user.email && (
                  <Alert role="alert">
                    {t(
                      "companySso.testMissingEmail",
                      "No email address received. Check your provider's email claim before inviting members.",
                    )}
                  </Alert>
                )}
              </Stack>
            )}
            <Button
              fullWidth
              fat
              loading={busy}
              onClick={() =>
                void run(async () => {
                  if (!company) return;
                  const { error: sessionError } =
                    await supabase.auth.setSession(company);
                  if (sessionError) throw sessionError;
                  markRunLocationChosen();
                  for (const key of [
                    "company-sso-session",
                    "company-original-session",
                  ])
                    sessionStorage.removeItem(key);
                  window.location.assign(
                    withBasePath(completed.active ? "/" : "/settings/identity"),
                  );
                })
              }
            >
              {completed.active
                ? t("companySso.continue", "Continue")
                : t("companySso.testPassed", "Return to SSO settings")}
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
                      setVerifiedForSetup(!!data.session);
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
                                setVerifiedForSetup(!!data.session);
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
            {setup && original && (
              <Button
                fullWidth
                fat
                loading={busy}
                disabled={!verifiedForSetup}
                onClick={() =>
                  void run(async () => {
                    const { error: sessionError } =
                      await supabase.auth.setSession(original);
                    if (sessionError) throw sessionError;
                    window.location.assign(withBasePath("/settings/identity"));
                  })
                }
              >
                {t("companySso.returnSetup", "Continue SSO setup")}
              </Button>
            )}
            {!company && !setup && (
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
            {!setup && (
              <Button
                variant="tertiary"
                fullWidth
                size="md"
                disabled={busy}
                onClick={() => setConnect(!connect)}
              >
                {connect
                  ? t(
                      "companySso.newAccount",
                      "I do not have an existing team account",
                    )
                  : t(
                      "companySso.existingAccount",
                      "Connect an existing team account",
                    )}
              </Button>
            )}
            {(error || company) && (
              <Button
                variant="tertiary"
                fullWidth
                size="md"
                disabled={busy}
                onClick={() => {
                  sessionStorage.removeItem("company-sso-attempt");
                  setCompany(null);
                  setError("");
                }}
              >
                {t("companySso.restart", "Start company sign-in again")}
              </Button>
            )}
            <Button
              as="a"
              href={withBasePath("/login")}
              variant="quiet"
              fullWidth
              size="md"
              leftSection={<Icon name="arrow-left" size={16} />}
            >
              {t("companySso.backToLogin", "Back to sign in")}
            </Button>
          </>
        )}
      </Stack>
    </AuthShell>
  );
}
