import { Group, Stack, Text } from "@mantine/core";
import { Icon, type IconName } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import { Banner } from "@editor/ui/Banner";
import { DetectionSummary } from "@editor/services/formDetection/progress";

const TYPE_META: Record<
  string,
  { icon: IconName; labelKey: string; fallback: string }
> = {
  text: {
    icon: "type",
    labelKey: "autoFormDetection.summary.textFields",
    fallback: "Text fields",
  },
  checkbox: {
    icon: "square-check",
    labelKey: "autoFormDetection.summary.checkboxes",
    fallback: "Checkboxes",
  },
  radio: {
    icon: "radio-checked",
    labelKey: "autoFormDetection.summary.radioButtons",
    fallback: "Radio buttons",
  },
  signature: {
    icon: "signature",
    labelKey: "autoFormDetection.summary.signatures",
    fallback: "Signatures",
  },
};

export default function DetectionSummaryPanel({
  summary,
}: {
  summary: DetectionSummary;
}) {
  const { t } = useTranslation();

  if (summary.unchecked === 0) return <SummaryBody summary={summary} />;

  return (
    <Stack gap="xs">
      {summary.total + summary.occupied > 0 && (
        <SummaryBody summary={summary} />
      )}
      <Banner
        tone="warning"
        icon={<Icon name="triangle-alert" size="1.1rem" />}
        title={t(
          "autoFormDetection.summary.uncheckedTitle",
          "Some pages were skipped",
        )}
        description={t(
          "autoFormDetection.summary.uncheckedBody",
          "{{count}} areas are on pages whose existing fields could not be read, so no fields were added there. Repair the PDF and run again to include them.",
          { count: summary.unchecked },
        )}
      />
    </Stack>
  );
}

function SummaryBody({ summary }: { summary: DetectionSummary }) {
  const { t } = useTranslation();

  if (summary.total === 0 && summary.occupied > 0) {
    return (
      <Banner
        tone="info"
        icon={<Icon name="badge-check" size="1.1rem" />}
        title={t(
          "autoFormDetection.summary.allOccupiedTitle",
          "No new fields added",
        )}
        description={t(
          "autoFormDetection.summary.allOccupiedBody",
          "Every form area found already has a field or a filled-in value.",
        )}
      />
    );
  }

  if (summary.total === 0) {
    return (
      <Banner
        tone="warning"
        icon={<Icon name="search" size="1.1rem" />}
        title={t("autoFormDetection.summary.noneTitle", "No form fields found")}
        description={t(
          "autoFormDetection.summary.noneBody",
          'The document may not contain form-like areas. Undo, switch sensitivity to "Thorough", and run again to look harder.',
        )}
      />
    );
  }

  const entries = Object.entries(summary.byType).sort((a, b) => b[1] - a[1]);

  return (
    <Stack gap="xs">
      <Group gap={6} wrap="nowrap">
        <Icon name="badge-check" size="1.15rem" />
        <Text size="sm" fw={600}>
          {t(
            "autoFormDetection.summary.title",
            "{{count}} fillable fields added",
            { count: summary.total },
          )}
        </Text>
      </Group>

      <Group gap="xs">
        {entries.map(([type, count]) => {
          const meta = TYPE_META[type] ?? {
            icon: "type",
            labelKey: `autoFormDetection.summary.${type}`,
            fallback: type,
          };
          return (
            <Group
              key={type}
              gap={4}
              wrap="nowrap"
              style={{
                border: "1px solid var(--c-border-subtle)",
                background: "var(--c-surface-sunken)",
                borderRadius: "var(--mantine-radius-xl)",
                padding: "0.125rem 0.5rem",
              }}
            >
              <Icon name={meta.icon} size="0.9rem" />
              <Text size="xs">
                {t(meta.labelKey, meta.fallback)}: {count}
              </Text>
            </Group>
          );
        })}
      </Group>

      {summary.pagesWithFields > 1 ? (
        <Text size="xs" c="dimmed">
          {t("autoFormDetection.summary.pages", "Across {{count}} pages.", {
            count: summary.pagesWithFields,
          })}
        </Text>
      ) : null}
    </Stack>
  );
}
