import { Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@editor/ui/Checkbox";
import { ToolCheckbox } from "@editor/components/tools/shared/ToolCheckbox";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { Tooltip } from "@editor/ui/Tooltip";
import {
  PageNumberInput,
  SignatureDetails,
  StampOptions,
} from "@editor/components/tools/certSign/SignatureAppearanceSettings";
import type { SessionStampSettings } from "@editor/types/signingSession";

interface SessionStampSettingsInputProps {
  value: SessionStampSettings;
  onChange: (settings: SessionStampSettings) => void;
  disabled?: boolean;
}

/** The owner's choices for every stamp; each participant picks their own image and position. */
export function SessionStampSettingsInput({
  value,
  onChange,
  disabled = false,
}: SessionStampSettingsInputProps) {
  const { t } = useTranslation();
  const set = <K extends keyof SessionStampSettings>(
    key: K,
    next: SessionStampSettings[K],
  ) => onChange({ ...value, [key]: next });
  const stampsShown = value.showSignature && !value.includeSummaryPage;

  return (
    <Stack gap="sm">
      <InfoHeading
        label={t(
          "certSign.collab.signatureSettings.title",
          "Signature Appearance",
        )}
        help={t(
          "certSign.collab.signatureSettings.ownerHelp",
          "Applies to every participant. Each participant chooses their own image and where their signature goes.",
        )}
      />
      <ToolCheckbox
        checked={value.showSignature}
        onChange={(event) => set("showSignature", event.currentTarget.checked)}
        label={t("certSign.appearance.showOnPage", "Show signature on page")}
        disabled={disabled}
      />
      {stampsShown && (
        <>
          <StampOptions
            values={value}
            onChange={(key, next) => onChange({ ...value, [key]: next })}
            disabled={disabled}
          />
          <PageNumberInput
            values={value}
            onChange={(key, next) => onChange({ ...value, [key]: next })}
            disabled={disabled}
            label={t(
              "certSign.collab.signatureSettings.defaultPage",
              "Default page when a participant does not choose a position",
            )}
          />
        </>
      )}
      <SignatureDetails
        values={value}
        onChange={(key, next) => {
          if (key !== "name") set(key, next);
        }}
        disabled={disabled}
        keys={["reason", "location"]}
      />
      <Group gap="xs" wrap="nowrap" align="center">
        <Checkbox
          label={t(
            "certSign.collab.sessionCreation.includeSummaryPage",
            "Include Signature Summary Page",
          )}
          checked={value.includeSummaryPage}
          onChange={(event) =>
            set("includeSummaryPage", event.currentTarget.checked)
          }
          disabled={disabled}
        />
        <HelpTip
          label={t(
            "certSign.collab.sessionCreation.includeSummaryPage",
            "Include Signature Summary Page",
          )}
          help={t(
            "certSign.collab.sessionCreation.includeSummaryPageHelp",
            "A summary page will be added at the end with all signature metadata. The digital certificate signature boxes on individual pages will be suppressed (wet signatures are unaffected).",
          )}
        />
      </Group>
    </Stack>
  );
}

function InfoHeading({ label, help }: { label: string; help: string }) {
  return (
    <Group gap="xs">
      <Text size="sm" fw={600}>
        {label}
      </Text>
      <HelpTip label={label} help={help} />
    </Group>
  );
}

function HelpTip({ label, help }: { label: string; help: string }) {
  return (
    <Tooltip content={help}>
      <ActionIcon variant="quiet" aria-label={label}>
        <Icon name="info" size={16} />
      </ActionIcon>
    </Tooltip>
  );
}
