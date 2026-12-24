import { useTranslation } from "react-i18next";
import { Group, Paper, Select, Stack, Text } from "@mantine/core";
import PendingBadge from "@editor/components/shared/config/PendingBadge";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { useAppConfig } from "@editor/contexts/AppConfigContext";
import { FALLBACK_TSA_PRESETS } from "@editor/hooks/tools/timestampPdf/useTimestampPdfParameters";
import {
  normaliseSignatureLevel,
  PADES_LEVELS,
  serverSignatureLevel,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import { useSignatureLevelText } from "@editor/hooks/tools/certSign/useSignatureLevelText";
import { Z_INDEX_OVER_CONFIG_MODAL } from "@editor/styles/zIndex";
import type { SecurityCardProps } from "@editor/components/shared/config/configSections/security/securityCardProps";

/** How certificate signatures are built for everyone on this server. */
export function CertificateSignaturesCard({
  settings,
  setSettings,
  isFieldPending,
  loginEnabled,
}: SecurityCardProps) {
  const { t } = useTranslation();
  const { config } = useAppConfig();
  const { levelLabels, levelDescriptions } = useSignatureLevelText();

  const minimum =
    normaliseSignatureLevel(settings?.signing?.minimumLevel) ?? "B-B";
  const minimumRank = Math.max(
    0,
    PADES_LEVELS.findIndex((level) => level === minimum),
  );
  // What the server really signs at, so a default below the minimum is not shown as in force.
  const level = serverSignatureLevel(settings?.signing?.defaultLevel, minimum);

  const presets = config?.timestampTsaPresets ?? FALLBACK_TSA_PRESETS;
  const tsaUrl = settings?.timestamp?.defaultTsaUrl || null;
  const tsaOptions = presets.map(({ url, label }) => ({ value: url, label }));
  for (const url of [...(settings?.timestamp?.customTsaUrls ?? []), tsaUrl]) {
    if (url && !tsaOptions.some((option) => option.value === url)) {
      tsaOptions.push({ value: url, label: url });
    }
  }

  const label = (text: string, field: string, info: string) => (
    <Group component="span" gap="xs">
      <span>{text}</span>
      <PendingBadge show={isFieldPending(field)} />
      <InfoTooltip label={info} />
    </Group>
  );
  const comboboxProps = {
    withinPortal: true,
    zIndex: Z_INDEX_OVER_CONFIG_MODAL,
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <Stack gap={4}>
          <Select
            name="signingDefaultLevel"
            label={label(
              t(
                "admin.settings.security.signing.defaultLevel.label",
                "Default signature level",
              ),
              "signing.defaultLevel",
              t(
                "admin.settings.security.signing.defaultLevel.description",
                "Used by Sign with Certificate and shared signing unless someone picks another level. Every level except Basic contacts servers on the internet.",
              ),
            )}
            data={(["B-B", "AUTO", "B-T", "B-LT", "B-LTA"] as const).map(
              (option) => ({
                value: option,
                label: levelLabels[option],
                disabled:
                  option !== "AUTO" &&
                  PADES_LEVELS.indexOf(option) < minimumRank,
              }),
            )}
            value={level}
            onChange={(value) =>
              setSettings({
                ...settings,
                signing: { ...settings?.signing, defaultLevel: value ?? "B-B" },
              })
            }
            allowDeselect={false}
            comboboxProps={comboboxProps}
            disabled={!loginEnabled}
          />
          <Text size="xs" c="dimmed">
            {levelDescriptions[level]}
          </Text>
        </Stack>
        <Select
          name="signingMinimumLevel"
          label={label(
            t(
              "admin.settings.security.signing.minimumLevel.label",
              "Minimum signature level",
            ),
            "signing.minimumLevel",
            t(
              "admin.settings.security.signing.minimumLevel.description",
              "Signing fails when this level can't be reached. Leave at Basic unless your policy requires more.",
            ),
          )}
          data={PADES_LEVELS.map((option) => ({
            value: option,
            label: levelLabels[option],
          }))}
          value={minimum}
          onChange={(value) =>
            setSettings({
              ...settings,
              signing: { ...settings?.signing, minimumLevel: value ?? "B-B" },
            })
          }
          allowDeselect={false}
          comboboxProps={comboboxProps}
          disabled={!loginEnabled}
        />
        <Select
          name="timestampDefaultTsaUrl"
          label={label(
            t(
              "admin.settings.security.signing.timestampServer.label",
              "Default timestamp server",
            ),
            "timestamp.defaultTsaUrl",
            t(
              "admin.settings.security.signing.timestampServer.description",
              "Used by the Timestamp tool and by every signature level above Basic. Add your own servers under security.timestamp.customTsaUrls in settings.yml.",
            ),
          )}
          data={tsaOptions}
          value={tsaUrl}
          onChange={(value) =>
            setSettings({
              ...settings,
              timestamp: {
                ...settings?.timestamp,
                defaultTsaUrl: value ?? undefined,
              },
            })
          }
          allowDeselect={false}
          comboboxProps={comboboxProps}
          disabled={!loginEnabled}
        />
      </Stack>
    </Paper>
  );
}
