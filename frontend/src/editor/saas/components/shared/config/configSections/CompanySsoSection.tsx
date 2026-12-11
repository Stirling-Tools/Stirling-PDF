import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Checkbox,
  CopyButton,
  FileInput,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import axios from "axios";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import { supabase } from "@editor/auth/supabase";
import { absoluteWithBasePath, withBasePath } from "@editor/constants/app";
import {
  companySsoRequest,
  companySsoError,
  type CompanySsoSettings,
} from "@editor/services/companySso";

function ConnectionValue({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation();
  return (
    <Group align="end" gap="xs" wrap="nowrap">
      <TextInput
        label={label}
        value={value}
        readOnly
        style={{ flex: 1, minWidth: 0 }}
      />
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Button
            variant="secondary"
            onClick={copy}
            aria-label={t("companySso.copyValue", "Copy {{label}}", { label })}
            leftSection={<Icon name={copied ? "check" : "copy"} size={16} />}
          >
            {copied ? t("common.copied", "Copied!") : t("common.copy", "Copy")}
          </Button>
        )}
      </CopyButton>
    </Group>
  );
}

/** Team leaders configure, test their own conversion, then explicitly require company SSO. */
export default function CompanySsoSection() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<CompanySsoSettings | null>(null);
  const [metadata, setMetadata] = useState<File | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<{
    message: string;
    reauthenticate: boolean;
  } | null>(null);
  const token = async () =>
    (await supabase.auth.getSession()).data.session?.access_token;
  const reload = useCallback(async () => {
    setSettings(
      await companySsoRequest<CompanySsoSettings>("settings", await token()),
    );
  }, []);
  const reportError = useCallback((failure: unknown) => {
    const code = axios.isAxiosError<{ code?: string }>(failure)
      ? failure.response?.data.code
      : undefined;
    setError({
      message: companySsoError(failure),
      reauthenticate: code === "REAUTHENTICATE" || code === "SIGN_IN_REQUIRED",
    });
  }, []);
  useEffect(() => {
    void reload()
      .catch(reportError)
      .finally(() => setBusy(false));
  }, [reload, reportError]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  const metadataError =
    metadata && metadata.size > 131072
      ? t(
          "companySso.metadataTooLarge",
          "Choose an XML file no larger than 128 KB.",
        )
      : undefined;
  const setupDisabled =
    busy || !settings?.available || !settings.eligible || metadata !== null;
  return (
    <Stack gap="md">
      <Group gap="xs" wrap="nowrap">
        <Title order={2} size="h4">
          {t("companySso.title", "Company single sign-on")}
        </Title>
        <InfoTooltip
          label={t(
            "companySso.setupIntro",
            "Connect your company's identity provider with SAML 2.0. Microsoft Entra ID and other SAML providers are supported.",
          )}
        />
      </Group>
      {busy && !settings && (
        <Group gap="xs" role="status">
          <Loader size="sm" />
          <Text size="sm">
            {t("companySso.loading", "Loading company SSO settings...")}
          </Text>
        </Group>
      )}
      {error && (
        <Alert role="alert" color="red">
          <Stack gap="xs">
            <Text size="sm">{error.message}</Text>
            <Group>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  error.reauthenticate
                    ? window.location.assign(
                        withBasePath("/company-sso?connect=1&setup=1"),
                      )
                    : void run(reload)
                }
              >
                {error.reauthenticate
                  ? t("companySso.signInAgain", "Sign in again")
                  : t("common.retry", "Retry")}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {settings && !settings.available && (
        <Alert>
          {t(
            "companySso.unavailable",
            "Company SSO setup and sign-in are temporarily unavailable. Contact Stirling support.",
          )}
        </Alert>
      )}
      {settings?.available && !settings.eligible && (
        <Alert>
          {settings.active
            ? t(
                "companySso.enterpriseExpired",
                "Enterprise access has ended. Existing members can still use company SSO. New members can join after Enterprise access is renewed.",
              )
            : t(
                "companySso.enterpriseOnly",
                "Company SSO setup requires an active Enterprise plan or trial.",
              )}
        </Alert>
      )}
      {settings && (settings.eligible || settings.active) && (
        <>
          <Alert>
            {settings.active
              ? t("companySso.active", "Company SSO is required for this team.")
              : t(
                  "companySso.draft",
                  "Setup is a draft. Your team's existing sign-in continues to work until you enable SSO.",
                )}
          </Alert>
          {!settings.active && (
            <>
              <Paper withBorder radius="md" p="md">
                <Stack gap="sm">
                  <Group gap="xs" wrap="nowrap">
                    <Title order={3} size="h5">
                      {t(
                        "companySso.providerStep",
                        "1. Configure your identity provider",
                      )}
                    </Title>
                    <InfoTooltip
                      ariaLabel={t(
                        "companySso.providerStep",
                        "1. Configure your identity provider",
                      )}
                      label={
                        <Stack gap="xs">
                          <span>
                            {t(
                              "companySso.entraHelp",
                              "In Entra, create an enterprise application and choose SAML single sign-on. Copy these values into Basic SAML Configuration. Include an email claim and assign yourself to the application before testing.",
                            )}
                          </span>
                          <span>
                            {t(
                              "companySso.metadataLimit",
                              "Upload an XML file up to 128 KB. Saving new metadata requires another test.",
                            )}
                          </span>
                        </Stack>
                      }
                    />
                  </Group>
                  <ConnectionValue
                    label={t("companySso.entityId", "Identifier (Entity ID)")}
                    value={settings.entityId}
                  />
                  <ConnectionValue
                    label={t("companySso.acsUrl", "Reply URL (ACS)")}
                    value={settings.acsUrl}
                  />
                  <FileInput
                    label={t("companySso.metadata", "Federation Metadata XML")}
                    accept=".xml,application/xml,text/xml"
                    value={metadata}
                    disabled={busy}
                    onChange={(file) => {
                      setMetadata(file);
                      setAcknowledged(false);
                    }}
                    error={metadataError}
                  />
                  <Group>
                    <Button
                      disabled={
                        !metadata ||
                        !!metadataError ||
                        !settings.available ||
                        !settings.eligible ||
                        busy
                      }
                      loading={busy}
                      onClick={() =>
                        void run(async () => {
                          if (!metadata) return;
                          await companySsoRequest("settings", await token(), {
                            metadataXml: await metadata.text(),
                          });
                          setMetadata(null);
                          setAcknowledged(false);
                          await reload();
                        })
                      }
                    >
                      {t("companySso.save", "Save SAML connection")}
                    </Button>
                  </Group>
                  {metadata && !metadataError && (
                    <Text size="xs" c="dimmed">
                      {t(
                        "companySso.unsavedMetadata",
                        "Save this metadata before testing or requiring SSO.",
                      )}
                    </Text>
                  )}
                </Stack>
              </Paper>
              {settings.connectionId && (
                <>
                  <Paper withBorder radius="md" p="md">
                    <Stack gap="sm">
                      <Group gap="xs" wrap="nowrap">
                        <Title order={3} size="h5">
                          {t(
                            "companySso.testStep",
                            "2. Test SSO and connect your account",
                          )}
                        </Title>
                        <InfoTooltip
                          label={t(
                            "companySso.testIntro",
                            "Sign in with both your existing Stirling account and your company identity. Your team, ownership, billing and data stay with the same account.",
                          )}
                        />
                      </Group>
                      <Group>
                        <Button
                          variant="secondary"
                          disabled={setupDisabled}
                          onClick={() =>
                            window.location.assign(
                              withBasePath(
                                `/company-sso?connection=${settings.connectionId}&connect=1`,
                              ),
                            )
                          }
                        >
                          {t("companySso.test", "Test and connect my account")}
                        </Button>
                      </Group>
                      {settings.tested && (
                        <Alert>
                          {t(
                            "companySso.testReady",
                            "A team leader has tested this configuration. The leader who completed the test can enable SSO.",
                          )}
                        </Alert>
                      )}
                    </Stack>
                  </Paper>
                  <Paper withBorder radius="md" p="md">
                    <Stack gap="sm">
                      <Title order={3} size="h5">
                        {t(
                          "companySso.enableStep",
                          "3. Require SSO for the team",
                        )}
                      </Title>
                      <Text size="sm" c="dimmed">
                        {t(
                          "companySso.enableImpact",
                          "Members will be asked to use company SSO. Existing members must connect their account once. New users assigned to your SAML app join as Members while Enterprise access is active.",
                        )}
                      </Text>
                      <Checkbox
                        checked={acknowledged}
                        disabled={setupDisabled || !settings.tested}
                        onChange={(e) =>
                          setAcknowledged(e.currentTarget.checked)
                        }
                        label={t(
                          "companySso.enableAcknowledgement",
                          "I have tested my own access and told members how to connect their accounts.",
                        )}
                      />
                      <Group>
                        <Button
                          disabled={
                            setupDisabled || !settings.tested || !acknowledged
                          }
                          loading={busy}
                          onClick={() =>
                            void run(async () => {
                              await companySsoRequest(
                                "activate",
                                await token(),
                                {},
                              );
                              await reload();
                            })
                          }
                        >
                          {t("companySso.enable", "Require company SSO")}
                        </Button>
                      </Group>
                    </Stack>
                  </Paper>
                </>
              )}
            </>
          )}
          {settings.active && settings.connectionId && (
            <Paper withBorder radius="md" p="md">
              <Stack gap="sm">
                <ConnectionValue
                  label={t("companySso.companyLink", "Company sign-in link")}
                  value={absoluteWithBasePath(
                    `/company-sso?connection=${settings.connectionId}`,
                  )}
                />
                <Group gap="xs" wrap="nowrap">
                  <Text size="sm" fw={500}>
                    {t(
                      "companySso.connectedCount",
                      "{{count}} accounts connected",
                      { count: settings.connectedUserIds.length },
                    )}
                  </Text>
                  <InfoTooltip
                    label={t(
                      "companySso.maintenance",
                      "Contact Stirling support to rotate metadata or recover an active connection.",
                    )}
                  />
                </Group>
                <Text size="sm" c="dimmed">
                  {t(
                    "companySso.leavers",
                    "Remove a leaver's access to the identity-provider application and remove them from Users. Directory sync is not enabled. A new successful company login can rejoin the team.",
                  )}
                </Text>
              </Stack>
            </Paper>
          )}
        </>
      )}
    </Stack>
  );
}
