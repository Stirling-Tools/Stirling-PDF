import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Alert,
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
import { Modal } from "@editor/ui/Modal";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import { Checkbox } from "@editor/ui/Checkbox";
import { useSaaSTeam } from "@editor/contexts/SaaSTeamContext";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { startCompanySignIn } from "@editor/services/companySsoLogin";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import { supabase } from "@editor/auth/supabase";
import { useAuth } from "@editor/auth/UseSession";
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
            "In Attributes & Claims, choose Persistent for NameID and use a stable identifier such as user.objectid. Map the separate email address claim to user.mail.",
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
            "Sign the assertion. Use a persistent NameID that stays the same when someone changes their email. Send their work email separately in the email attribute.",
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

/** Testing, enabling the owner's account and requiring team SSO are separate actions. */
export default function CompanySsoSection() {
  const { t } = useTranslation();
  const { refreshTeams } = useSaaSTeam();
  const { session } = useAuth();
  const [confirmed, setConfirmed] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const fileId = useId();
  const replacement = useRef<HTMLInputElement>(null);
  const replaceLabel = t("companySso.replaceXml", "Replace XML");
  const [settings, setSettings] = useState<CompanySsoSettings | null>(null);
  const [metadata, setMetadata] = useState<File | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<{
    message: string;
    reauthenticate: boolean;
  } | null>(null);
  const token = async () =>
    (await supabase.auth.getSession()).data.session?.access_token;
  const reload = useCallback(async () => {
    setConfirmed(false);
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
    setBusy(true);
    setPolicyOpen(false);
    void reload()
      .catch(reportError)
      .finally(() => setBusy(false));
  }, [reload, reportError, session?.user.id]);
  useEffect(() => {
    if (busy || !settings || policyOpen || metadata) return;
    const refresh = () => {
      void run(reload);
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [busy, settings, policyOpen, metadata, reload]);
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
  async function applyChange(action: "activate" | "require" | "optional") {
    if (!settings?.connectionId) return;
    setConfirmed(false);
    setPolicyOpen(false);
    await companySsoRequest(action, await token(), {
      connectionId: settings.connectionId,
      revision: settings.revision,
      confirmed: action === "activate" ? confirmed : policyOpen,
    });
    await reload();
    await refreshTeams();
  }
  async function saveMetadata() {
    if (!metadata || !settings) return;
    const metadataXml = await metadata.text();
    const root = new DOMParser().parseFromString(
      metadataXml,
      "application/xml",
    ).documentElement;
    const entity = root.getAttribute("entityID");
    if (root.localName !== "EntityDescriptor" || !entity)
      throw new Error(
        t(
          "companySso.invalidXml",
          "Choose the federation metadata XML from your SAML application.",
        ),
      );
    if (settings.connectionId && issuer && entity !== issuer)
      throw new Error(
        t(
          "companySso.wrongIssuer",
          "This file has a different Entity ID. Choose metadata from the original identity provider.",
        ),
      );
    await companySsoRequest("settings", await token(), {
      metadataXml,
    });
    setSettings(null);
    setMetadata(null);
    await reload();
  }
  const chooseMetadata = (file: File | null) => {
    setConfirmed(false);
    setError(null);
    setMetadata(file);
  };
  const saved = !!settings?.connectionId && !metadata;
  const tested = saved && settings?.tested;
  const issuer = settings?.providerEntityId;
  const providerName =
    issuer &&
    /^https:\/\/sts\.windows\.net\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/?$/i.test(
      issuer,
    )
      ? "Microsoft Entra ID"
      : issuer;
  let metadataError: string | undefined;
  if (metadata?.size === 0) {
    metadataError = t(
      "companySso.metadataEmpty",
      "This file is empty. Choose a SAML metadata XML file.",
    );
  } else if (metadata && metadata.size > 131072) {
    metadataError = t(
      "companySso.metadataTooLarge",
      "Choose an XML file no larger than 128 KB.",
    );
  }
  const setupDisabled =
    busy || !settings?.available || !settings.eligible || metadata !== null;
  const policyLabel = t("companySso.require", "Require company SSO");
  let policyHint: string | undefined;
  if (!settings?.available) {
    policyHint = t(
      "companySso.requireUnavailable",
      "Company SSO is temporarily unavailable.",
    );
  } else if (!settings.eligible) {
    policyHint = t(
      "companySso.requireEnterprise",
      "Renew Enterprise access to change this setting.",
    );
  } else if (!settings.canChangePolicy) {
    policyHint = t(
      "companySso.requireLogin",
      "You signed in without SSO. Use the company sign-in link above to change this setting.",
    );
  }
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
                        "Upload your provider's metadata XML (up to 128 KB). It contains the issuer, sign-in URL and public signing certificate. Replacement files must use the same issuer (Entity ID). Test again after saving.",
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
                            chooseMetadata(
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
                        onChange={chooseMetadata}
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
                        onClick={() => void run(saveMetadata)}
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
                              "Testing won’t link your account. To test a different work account, sign out of your identity provider first, then select Test again.",
                            )}
                          />
                        </Group>
                        <Button
                          style={{ marginInlineStart: "auto" }}
                          variant="secondary"
                          disabled={setupDisabled}
                          onClick={() =>
                            void run(async () => {
                              setConfirmed(false);
                              setSettings({
                                ...settings,
                                tested: false,
                                testedEmail: null,
                              });
                              if (settings.connectionId)
                                await startCompanySignIn(
                                  settings.connectionId,
                                  "setup",
                                  await token(),
                                );
                            })
                          }
                        >
                          {settings.tested
                            ? t("companySso.testAgain", "Test again")
                            : t("companySso.test", "Test connection")}
                        </Button>
                      </Group>
                      {tested && (
                        <Stack gap="xs">
                          {[
                            t("companySso.testSignIn", "SAML sign-in verified"),
                            settings.testedEmail &&
                              t(
                                "companySso.testEmail",
                                "Work account verified ({{email}})",
                                { email: settings.testedEmail },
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
                          {!settings.testedEmail && (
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
                </>
              )}
            </>
          )}
          {settings.active && settings.connectionId && (
            <Paper withBorder radius="md" p="md">
              <Stack gap="md">
                <Title order={2} size="h5">
                  {t(
                    "companySso.connectedCount",
                    "{{count}} accounts connected",
                    {
                      count: settings.connectedUserIds.length,
                    },
                  )}
                </Title>
                <ConnectionValue
                  label={t("companySso.companyLink", "Company sign-in link")}
                  value={absoluteWithBasePath(
                    `/company-sso?connection=${settings.connectionId}`,
                  )}
                />
                <Group justify="space-between" wrap="nowrap">
                  <Group gap="xs" wrap="nowrap">
                    <Text fw={500}>{policyLabel}</Text>
                    <ToolInfoTooltip
                      ariaLabel={t("companySso.aboutField", "About {{label}}", {
                        label: policyLabel,
                      })}
                      label={t(
                        "companySso.requireImpact",
                        "When enabled, all team members must sign in through your identity provider. Passwords and personal API keys will no longer work.",
                      )}
                    />
                  </Group>
                  <Tooltip
                    content={policyHint}
                    disabled={!policyHint}
                    position="bottom"
                    maxWidth={260}
                    arrow
                  >
                    <span
                      style={{ display: "inline-flex" }}
                      tabIndex={policyHint ? 0 : undefined}
                      role={policyHint ? "group" : undefined}
                      aria-label={policyHint ? policyLabel : undefined}
                    >
                      <ToggleSwitch
                        aria-label={policyLabel}
                        checked={settings.required}
                        disabled={setupDisabled || !settings.canChangePolicy}
                        onChange={() => setPolicyOpen(true)}
                      />
                    </span>
                  </Tooltip>
                </Group>
              </Stack>
              <Modal
                open={policyOpen}
                onClose={() => setPolicyOpen(false)}
                title={
                  settings.required
                    ? t("companySso.optionalTitle", "Make SSO optional?")
                    : t("companySso.requireTitle", "Require SSO for everyone?")
                }
                footer={
                  <Group justify="flex-end">
                    <Button
                      variant="secondary"
                      onClick={() => setPolicyOpen(false)}
                    >
                      {t("common.cancel", "Cancel")}
                    </Button>
                    <Button
                      disabled={setupDisabled || !settings.canChangePolicy}
                      onClick={() =>
                        void run(() =>
                          applyChange(
                            settings.required ? "optional" : "require",
                          ),
                        )
                      }
                    >
                      {settings.required
                        ? t("companySso.optional", "Make SSO optional")
                        : policyLabel}
                    </Button>
                  </Group>
                }
              >
                <Text size="sm">
                  {settings.required
                    ? t(
                        "companySso.optionalConfirm",
                        "Members can use their previous sign-in methods and personal API keys again. SSO stays enabled and accounts stay linked.",
                      )
                    : t(
                        "companySso.requireConfirm",
                        "Everyone will need company SSO to access this team. Other sign-in methods and personal API keys will stop working immediately.",
                      )}
                </Text>
              </Modal>
            </Paper>
          )}
          {settings.connectionId && !settings.active && settings.eligible && (
            <Paper withBorder radius="md" p="md">
              <Stack gap="sm">
                <Group gap="xs" wrap="nowrap">
                  <Title order={2} size="h5">
                    {t("companySso.enableStep", "3. Enable SSO")}
                  </Title>
                  <ToolInfoTooltip
                    label={t(
                      "companySso.enableImpact",
                      "Enabling SSO links the work account you tested. Next time, you can sign in with SSO or keep using your current sign-in method.",
                    )}
                  />
                </Group>
                <Group gap="sm">
                  {tested && settings.providerEntityId && (
                    <div
                      style={{
                        flex: "1 1 20rem",
                        minWidth: 0,
                        overflowWrap: "anywhere",
                      }}
                    >
                      <Checkbox
                        checked={confirmed}
                        disabled={setupDisabled}
                        onChange={(event) =>
                          setConfirmed(event.currentTarget.checked)
                        }
                        label={t(
                          "companySso.enableConfirm",
                          "I confirm that {{issuer}} will manage SSO for my Stirling account.",
                          { issuer: providerName },
                        )}
                      />
                    </div>
                  )}
                  <Button
                    style={{ marginInlineStart: "auto" }}
                    disabled={
                      setupDisabled ||
                      !confirmed ||
                      !tested ||
                      !settings.providerEntityId
                    }
                    loading={busy}
                    onClick={() => void run(() => applyChange("activate"))}
                  >
                    {t("companySso.enable", "Enable company SSO")}
                  </Button>
                </Group>
              </Stack>
            </Paper>
          )}
        </>
      )}
    </Stack>
  );
}
