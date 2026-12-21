import { Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { SignatureValidationSignature } from "@editor/types/validateSignature";
import { Icon, type IconName } from "@editor/ui/Icon";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import {
  evidenceRoleText,
  evidenceStatusText,
  evidenceTone,
  type EvidenceTone,
} from "@editor/hooks/tools/validateSignature/utils/longTermValidation";

const TONE_ICON: Record<EvidenceTone, IconName> = {
  good: "circle-check",
  bad: "circle-x",
  missing: "circle-alert",
  neutral: "shield-check",
};

const TONE_COLOR: Record<EvidenceTone, string> = {
  good: "var(--c-success)",
  bad: "var(--c-danger)",
  missing: "var(--c-warning)",
  neutral: "var(--c-text-muted)",
};

interface EmbeddedEvidenceListProps {
  signature: SignatureValidationSignature;
}

export function EmbeddedEvidenceList({ signature }: EmbeddedEvidenceListProps) {
  const { t } = useTranslation();
  if (signature.offlineEvidence.length === 0) return null;

  return (
    <Stack gap={6}>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">
        {t(
          "validateSignature.longTerm.evidenceLabel",
          "Embedded revocation data",
        )}
      </Text>
      {signature.offlineEvidence.map((entry) => {
        const tone = evidenceTone(entry.status);
        return (
          <Group
            key={`${entry.role}-${entry.subjectDN}`}
            gap="xs"
            wrap="nowrap"
            align="flex-start"
          >
            <Icon
              name={TONE_ICON[tone]}
              size={16}
              style={{ color: TONE_COLOR[tone], flexShrink: 0, marginTop: 2 }}
            />
            <div style={{ minWidth: 0 }}>
              <Text size="sm" fw={500}>
                {evidenceRoleText(entry.role, t)}
                {" · "}
                {evidenceStatusText(entry.status, t)}
              </Text>
              <Text size="xs" c="dimmed" style={{ wordBreak: "break-word" }}>
                <PrivateContent>{entry.subjectDN}</PrivateContent>
              </Text>
            </div>
          </Group>
        );
      })}
    </Stack>
  );
}
