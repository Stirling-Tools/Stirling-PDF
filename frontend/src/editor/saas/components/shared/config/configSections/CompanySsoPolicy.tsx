import { Group, Paper, Stack, Text, Title } from "@mantine/core";
import { Modal } from "@editor/ui/Modal";
import { ToggleSwitch } from "@editor/ui/ToggleSwitch";
import { Tooltip } from "@editor/components/shared/Tooltip";
import { absoluteWithBasePath } from "@editor/constants/app";
import { ConnectionValue } from "@editor/components/shared/config/configSections/CompanySsoFields";
import { Button } from "@editor/ui/Button";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import type { CompanySsoSettings } from "@editor/services/companySso";

/** Changing the team sign-in policy requires confirmation in both directions. */
export function CompanySsoPolicy({
  settings,
  busy,
  policyOpen,
  setPolicyOpen,
  onConfirm,
}: {
  settings: CompanySsoSettings;
  busy: boolean;
  policyOpen: boolean;
  setPolicyOpen: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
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
  const disabled = busy || !!policyHint;
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="md">
        <Title order={2} size="h5">
          {t("companySso.connectedCount", "{{count}} accounts connected", {
            count: settings.connectedUserIds.length,
          })}
        </Title>
        <ConnectionValue
          label={t("companySso.companyLink", "Company sign-in link")}
          help={
            settings.discoveryDomains?.length
              ? t(
                  "companySso.linkDomains",
                  "Employees can also sign in with a work email at {{domains}}.",
                  { domains: settings.discoveryDomains.join(", ") },
                )
              : t(
                  "companySso.linkOnly",
                  "Employees can use this link right away. For work email sign-in, send your Stirling contact the link and each email domain you use.",
                )
          }
          value={absoluteWithBasePath(
            `/company-sso?connection=${settings.connectionId}`,
          )}
        />
        <Group justify="space-between" gap="xs">
          <Text fw={500}>
            {t("companySso.domainLabel", "Work email sign-in")}
          </Text>
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            {settings.discoveryDomains?.length
              ? settings.discoveryDomains.join(", ")
              : t(
                  "companySso.domainRequest",
                  "Ask your Stirling contact to add a domain",
                )}
          </Text>
        </Group>
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <Text fw={500}>{policyLabel}</Text>
            <ToolInfoTooltip
              ariaLabel={t("companySso.aboutField", "About {{label}}", {
                label: policyLabel,
              })}
              label={t(
                "companySso.requireImpact",
                "Everyone must use company SSO to sign in to Stirling. API keys and MCP connections keep working.",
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
                disabled={disabled}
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
            <Button variant="secondary" onClick={() => setPolicyOpen(false)}>
              {t("common.cancel", "Cancel")}
            </Button>
            <Button disabled={disabled} onClick={onConfirm}>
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
                "Members can use their previous sign-in methods again. SSO stays enabled and accounts stay linked.",
              )
            : t(
                "companySso.requireConfirm",
                "Everyone must use company SSO to sign in to Stirling. Other sign-in methods stop working immediately. API keys and MCP connections keep working.",
              )}
        </Text>
      </Modal>
    </Paper>
  );
}
