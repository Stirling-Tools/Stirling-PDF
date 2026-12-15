import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Checkbox,
  CopyButton,
  FileInput,
  Group,
  Input,
  List,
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
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { StatusBadge } from "@editor/ui/StatusBadge";
import { startCompanySignIn } from "@editor/services/companySsoLogin";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import { supabase } from "@editor/auth/supabase";
import { absoluteWithBasePath, withBasePath } from "@editor/constants/app";
import {
  companySsoRequest,
  companySsoError,
  type CompanySsoSettings,
} from "@editor/services/companySso";

function ProviderSetup() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<"entra" | "other">("entra");
  const guideId = useId();
  const steps =
    provider === "entra"
      ? [
          t(
            "companySso.entraApp",
            "In Microsoft Entra, create a non-gallery enterprise application for Stirling. Choose Single sign-on → SAML.",
          ),
          t(
            "companySso.entraUrls",
            "In Basic SAML Configuration, paste the Identifier and Reply URL shown below.",
          ),
          t(
            "companySso.entraClaims",
            "In Attributes & Claims, use a persistent Name ID and map the email address claim to user.mail. Check that your test account has an email address.",
          ),
          t(
            "companySso.entraAccess",
            "Set Assignment required to Yes. Under Users and groups, assign yourself before testing.",
          ),
          t(
            "companySso.entraFile",
            "Under SAML Certificates, download Federation Metadata XML and upload it here.",
          ),
        ]
      : [
          t(
            "companySso.samlApp",
            "Create a SAML 2.0 application. Copy the Identifier into Entity ID or Audience and the Reply URL into the ACS field.",
          ),
          t(
            "companySso.samlClaims",
            "Sign the assertion. Send a persistent or emailAddress NameID and include the user's work email in the email attribute.",
          ),
          t(
            "companySso.samlFile",
            "Assign yourself to the application. Export the identity provider's metadata XML and upload it here.",
          ),
        ];
  return (
    <>
      <Group justify="space-between" gap="xs">
        <Group gap="xs" wrap="nowrap">
          <Title order={2} size="h5">
            {t(
              "companySso.providerStep",
              "1. Configure your identity provider",
            )}
          </Title>
          <ToolInfoTooltip
            label={t(
              "companySso.setupIntro",
              "Connect a SAML 2.0 identity provider. Your team's sign-in stays the same until you require SSO.",
            )}
          />
        </Group>
        <Button
          style={{ marginInlineStart: "auto" }}
          variant="tertiary"
          size="sm"
          leftSection={<Icon name="book-open" size={16} />}
          rightSection={
            <Icon name={open ? "chevron-up" : "chevron-down"} size={14} />
          }
          aria-expanded={open}
          aria-controls={guideId}
          onClick={() => setOpen(!open)}
        >
          {t("companySso.guide", "Setup guide")}
        </Button>
      </Group>
      <div id={guideId} hidden={!open}>
        {open && (
          <Stack gap="xs" align="start">
            <SegmentedControl
              ariaLabel={t("companySso.guideProvider", "Identity provider")}
              value={provider}
              onChange={setProvider}
              options={[
                { value: "entra", label: "Microsoft Entra ID" },
                {
                  value: "other",
                  label: t("companySso.otherSaml", "Other SAML"),
                },
              ]}
            />
            <List type="ordered" size="sm" spacing="xs" withPadding>
              {steps.map((step) => (
                <List.Item key={step}>{step}</List.Item>
              ))}
            </List>
          </Stack>
        )}
      </div>
    </>
  );
}

const xmlTypes = ".xml,application/xml,text/xml";

function FieldLabel({
  id,
  label,
  help,
}: {
  id: string;
  label: string;
  help?: string;
}) {
  const { t } = useTranslation();
  return (
    <Group gap={6} wrap="nowrap">
      <Input.Label htmlFor={id}>{label}</Input.Label>
      {help && (
        <ToolInfoTooltip
          ariaLabel={t("companySso.aboutField", "About {{label}}", { label })}
          label={help}
        />
      )}
    </Group>
  );
}

function ConnectionValue({
  label,
  value,
  help,
}: {
  label: string;
  value: string;
  help?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <Group align="end" gap="xs" wrap="nowrap">
      <Stack gap={4} flex={1} miw={0}>
        <FieldLabel id={id} label={label} help={help} />
        <TextInput id={id} value={value} readOnly />
      </Stack>
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Button
            variant="secondary"
            size="md"
            px="sm"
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
  const fileId = useId();
  const replacement = useRef<HTMLInputElement>(null);
  const replaceLabel = t("companySso.replaceXml", "Replace XML");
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
      reauthenticate: code === "SIGN_IN_REQUIRED",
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
  const saved = !!settings?.connectionId && !metadata;
  const selectMetadata = (file: File | null) => {
    setMetadata(file);
    setAcknowledged(false);
  };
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
      {busy && !settings && (
        <Group gap="xs" role="status">
          <Loader size="sm" />
          <Text size="sm">
            {t("companySso.loading", "Loading company SSO settings...")}
          </Text>
        </Group>
      )}
      {error && (
        <Alert role="alert" color={error.reauthenticate ? "blue" : "red"}>
          <Stack gap="xs">
            <Text size="sm">{error.message}</Text>
            <Group justify="flex-end">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  error.reauthenticate
                    ? window.location.assign(
                        withBasePath("/login?next=%2Fsettings%2Fidentity"),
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
          {settings.active && (
            <Alert>
              {t("companySso.active", "Company SSO is required for this team.")}
            </Alert>
          )}
          {!settings.active && (
            <>
              <Paper withBorder radius="md" p="md">
                <Stack gap="sm">
                  <ProviderSetup />
                  <ConnectionValue
                    label={t("companySso.entityId", "Identifier (Entity ID)")}
                    help={t(
                      "companySso.entityHelp",
                      "Paste this into Identifier or Audience in your SAML app. It identifies Stirling to your provider.",
                    )}
                    value={settings.entityId}
                  />
                  <ConnectionValue
                    label={t("companySso.acsUrl", "Reply URL (ACS)")}
                    help={t(
                      "companySso.acsHelp",
                      "Paste this into Reply URL in your SAML app. Your provider sends the signed sign-in response here.",
                    )}
                    value={settings.acsUrl}
                  />
                  <Stack gap={4}>
                    <FieldLabel
                      id={fileId}
                      label={t(
                        "companySso.metadata",
                        "Federation Metadata XML",
                      )}
                      help={t(
                        "companySso.metadataHelp",
                        "Upload your provider's metadata XML, up to 128 KB. It contains the issuer, sign-in URL and public signing certificate. Replacing the file requires a new test.",
                      )}
                    />
                    {saved ? (
                      <Group gap="xs" justify="space-between">
                        {settings.providerEntityId && (
                          <Text
                            size="sm"
                            style={{
                              flex: "1 1 16rem",
                              overflowWrap: "anywhere",
                            }}
                          >
                            <Text span fw={500}>
                              {t("companySso.issuer", "Issuer")}
                            </Text>{" "}
                            <bdi>{settings.providerEntityId}</bdi>
                          </Text>
                        )}
                        <input
                          hidden
                          type="file"
                          ref={replacement}
                          accept={xmlTypes}
                          disabled={busy}
                          onChange={(event) =>
                            selectMetadata(
                              event.currentTarget.files?.[0] ?? null,
                            )
                          }
                        />
                        <Button
                          style={{ marginInlineStart: "auto" }}
                          id={fileId}
                          aria-label={replaceLabel}
                          variant="secondary"
                          disabled={busy}
                          onClick={() => replacement.current?.click()}
                          leftSection={<Icon name="file-up" size={16} />}
                        >
                          {replaceLabel}
                        </Button>
                      </Group>
                    ) : (
                      <FileInput
                        id={fileId}
                        leftSection={<Icon name="file-up" size={16} />}
                        placeholder={t(
                          "companySso.chooseXml",
                          "Choose an XML file",
                        )}
                        clearable
                        clearButtonProps={{
                          "aria-label": t(
                            "companySso.clearXml",
                            "Clear selected XML file",
                          ),
                        }}
                        accept={xmlTypes}
                        value={metadata}
                        disabled={busy}
                        onChange={selectMetadata}
                        error={metadataError}
                      />
                    )}
                  </Stack>
                  {!saved && (
                    <Group justify="flex-end">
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
                            setSettings(null);
                            selectMetadata(null);
                            await reload();
                          })
                        }
                      >
                        {t("companySso.save", "Save SAML connection")}
                      </Button>
                    </Group>
                  )}
                  {settings.connectionId && metadata && !metadataError && (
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
                      <Group gap="xs">
                        <Group gap="xs" wrap="nowrap">
                          <Title order={2} size="h5">
                            {t(
                              "companySso.testStep",
                              "2. Test your connection",
                            )}
                          </Title>
                          <ToolInfoTooltip
                            label={t(
                              "companySso.testIntro",
                              "Sign in with your provider to connect your company identity to this Stirling account. Only the leader who passes the test can require SSO.",
                            )}
                          />
                        </Group>
                        {settings.tested && saved && (
                          <StatusBadge tone="success">
                            {t("companySso.testReady", "Test passed")}
                          </StatusBadge>
                        )}
                        <Button
                          style={{ marginInlineStart: "auto" }}
                          variant="secondary"
                          disabled={setupDisabled}
                          onClick={() =>
                            void run(async () => {
                              if (settings.connectionId)
                                await startCompanySignIn(
                                  settings.connectionId,
                                  "setup",
                                  await token(),
                                );
                            })
                          }
                        >
                          {t("companySso.test", "Test connection")}
                        </Button>
                      </Group>
                      {settings.tested && saved && (
                        <Stack gap="xs">
                          {[
                            t("companySso.testSignIn", "SAML sign-in verified"),
                            t(
                              "companySso.testIdentity",
                              "Company identity received",
                            ),
                            settings.emailReceived &&
                              t(
                                "companySso.testEmail",
                                "Email address received",
                              ),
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
                          {settings.emailReceived === false && (
                            <Alert role="alert">
                              {t(
                                "companySso.testMissingEmail",
                                "No email address received. Check your provider's email claim before inviting members.",
                              )}
                            </Alert>
                          )}
                        </Stack>
                      )}
                    </Stack>
                  </Paper>
                  <Paper withBorder radius="md" p="md">
                    <Stack gap="sm">
                      <Title order={2} size="h5">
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
                      <Group justify="flex-end">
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
                  <ToolInfoTooltip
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
