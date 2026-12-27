import { useId, useRef } from "react";
import {
  Alert,
  FileInput,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import { Checkbox } from "@editor/ui/Checkbox";
import { CompanySsoGuide } from "@editor/components/shared/config/configSections/CompanySsoGuide";
import {
  FieldLabel,
  ProviderValues,
} from "@editor/components/shared/config/configSections/CompanySsoFields";
import { Button } from "@editor/ui/Button";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import type { CompanySsoSettings } from "@editor/services/companySso";

const xmlTypes = ".xml,application/xml,text/xml";

interface StepProps {
  settings: CompanySsoSettings;
  busy: boolean;
  metadata: File | null;
}

/** The draft XML stays local until the leader explicitly saves it. */
export function ProviderSetup({
  settings,
  busy,
  metadata,
  chooseMetadata,
  onSave,
}: StepProps & {
  chooseMetadata: (file: File | null) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const fileId = useId();
  const replacement = useRef<HTMLInputElement>(null);
  const replaceLabel = t("companySso.replaceXml", "Replace XML");
  const saved = !!settings?.connectionId && !metadata;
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
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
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
          <CompanySsoGuide settings={settings} />
        </Group>
        <ProviderValues settings={settings} />
        <Stack gap={4}>
          <FieldLabel
            id={fileId}
            label={t("companySso.metadata", "Federation Metadata XML")}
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
                  chooseMetadata(event.currentTarget.files?.[0] ?? null)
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
              placeholder={t("companySso.chooseXml", "Choose an XML file")}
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
              onClick={onSave}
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
  );
}

/** A pending replacement invalidates the displayed test until saved or cleared. */
export function TestConnection({
  settings,
  busy,
  metadata,
  onTest,
}: StepProps & { onTest: () => void }) {
  const { t } = useTranslation();
  const tested = settings.tested && !metadata;
  const setupDisabled =
    busy || !settings?.available || !settings.eligible || metadata !== null;
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group gap="xs">
          <Group gap="xs" wrap="nowrap">
            <Title order={2} size="h5">
              {t("companySso.testStep", "2. Test your connection")}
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
            onClick={onTest}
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
                t("companySso.testEmail", "Work account verified ({{email}})", {
                  email: settings.testedEmail,
                }),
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
  );
}

/** Activation links the tested identity only after explicit confirmation. */
export function EnableSso({
  settings,
  busy,
  metadata,
  confirmed,
  setConfirmed,
  onEnable,
}: StepProps & {
  confirmed: boolean;
  setConfirmed: (checked: boolean) => void;
  onEnable: () => void;
}) {
  const { t } = useTranslation();
  const tested = settings.tested && !metadata;
  const issuer = settings?.providerEntityId;
  const providerName =
    issuer &&
    /^https:\/\/sts\.windows\.net\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/?$/i.test(
      issuer,
    )
      ? "Microsoft Entra ID"
      : issuer;
  const setupDisabled =
    busy || !settings?.available || !settings.eligible || metadata !== null;
  return (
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
                onChange={(event) => setConfirmed(event.currentTarget.checked)}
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
            onClick={onEnable}
          >
            {t("companySso.enable", "Enable company SSO")}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
