import { Stack, Text, Group } from "@mantine/core";
import { Icon, type IconName } from "@editor/ui/Icon";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import {
  AutoFormDetectionParameters,
  DetectionSensitivity,
} from "@editor/hooks/tools/autoFormDetection/useAutoFormDetectionParameters";

interface AutoFormDetectionSettingsProps {
  parameters: AutoFormDetectionParameters;
  onParameterChange: <K extends keyof AutoFormDetectionParameters>(
    key: K,
    value: AutoFormDetectionParameters[K],
  ) => void;
  disabled?: boolean;
}

const FIELD_TYPES: { icon: IconName; key: string; fallback: string }[] = [
  { icon: "type", key: "text", fallback: "Text fields" },
  {
    icon: "square-check",
    key: "checkboxes",
    fallback: "Checkboxes",
  },
  { icon: "signature", key: "signatures", fallback: "Signatures" },
] as const;

export default function AutoFormDetectionSettings({
  parameters,
  onParameterChange,
  disabled,
}: AutoFormDetectionSettingsProps) {
  const { t } = useTranslation();

  const sensitivity = parameters.sensitivity ?? "balanced";
  const sensitivityHint: Record<DetectionSensitivity, string> = {
    low: t(
      "autoFormDetection.sensitivity.lowHint",
      "Only very confident matches. Finds fewer fields but makes fewer mistakes.",
    ),
    balanced: t(
      "autoFormDetection.sensitivity.balancedHint",
      "Recommended for most forms.",
    ),
    high: t(
      "autoFormDetection.sensitivity.highHint",
      "Finds more fields, but may add some where none belong.",
    ),
  };

  return (
    <Stack gap="sm">
      <div>
        <Text size="sm" fw={500} mb={4}>
          {t("autoFormDetection.detects.label", "Finds and makes fillable")}
        </Text>
        <Group gap="xs">
          {FIELD_TYPES.map((f) => (
            <Group
              key={f.key}
              gap={4}
              wrap="nowrap"
              style={{
                border: "1px solid var(--c-border-subtle)",
                borderRadius: "var(--mantine-radius-xl)",
                padding: "0.125rem 0.5rem",
              }}
            >
              <Icon name={f.icon} size="0.9rem" />
              <Text size="xs">
                {t(`autoFormDetection.detects.${f.key}`, f.fallback)}
              </Text>
            </Group>
          ))}
        </Group>
      </div>

      <div>
        <Group gap={4} wrap="nowrap" mb={4}>
          <Text size="sm" fw={500}>
            {t("autoFormDetection.sensitivity.label", "Detection sensitivity")}
          </Text>
          <ToolInfoTooltip label={sensitivityHint[sensitivity]} />
        </Group>
        <SegmentedControl<DetectionSensitivity>
          fullWidth
          value={sensitivity}
          disabled={disabled}
          onChange={(v) => onParameterChange("sensitivity", v)}
          ariaLabel={t(
            "autoFormDetection.sensitivity.label",
            "Detection sensitivity",
          )}
          options={[
            {
              value: "low",
              label: t("autoFormDetection.sensitivity.low", "Strict"),
            },
            {
              value: "balanced",
              label: t("autoFormDetection.sensitivity.balanced", "Balanced"),
            },
            {
              value: "high",
              label: t("autoFormDetection.sensitivity.high", "Thorough"),
            },
          ]}
        />
      </div>
    </Stack>
  );
}
