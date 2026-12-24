import { useId } from "react";
import { CopyButton, Group, Input, Stack, TextInput } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "@editor/hooks/useTranslation";
import type { CompanySsoSettings } from "@editor/services/companySso";

/** Labels the associated input and keeps field help separate from its accessible name. */
export function FieldLabel({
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

/** Copies the full value even when a narrow field clips the displayed URL. */
export function ConnectionValue({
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

/** The guide and setup form must use the same service provider values. */
export function ProviderValues({
  settings,
  guide = false,
}: {
  settings: CompanySsoSettings;
  guide?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ConnectionValue
        label={t("companySso.entityId", "Identifier (Entity ID)")}
        help={
          guide
            ? undefined
            : t(
                "companySso.entityHelp",
                "Paste this into Identifier or Audience in your SAML app. It identifies Stirling to your provider.",
              )
        }
        value={settings.entityId}
      />
      <ConnectionValue
        label={t("companySso.acsUrl", "Reply URL (ACS)")}
        help={
          guide
            ? undefined
            : t(
                "companySso.acsHelp",
                "Paste this into Reply URL in your SAML app. Your provider sends the signed sign-in response here.",
              )
        }
        value={settings.acsUrl}
      />
    </>
  );
}
