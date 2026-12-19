import { Group, Modal, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Z_INDEX_OVER_UNSAVED_PROMPT } from "@editor/styles/zIndex";

export interface RedactionSaveWarningModalProps {
  opened: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Warns that saving makes the redactions permanent. */
export function RedactionSaveWarningModal({
  opened,
  onConfirm,
  onCancel,
}: RedactionSaveWarningModalProps) {
  const { t } = useTranslation();
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title={t("redact.manual.saveWarning.title", "Save redactions?")}
      centered
      size="md"
      zIndex={Z_INDEX_OVER_UNSAVED_PROMPT}
      data-testid="redaction-save-warning"
    >
      <Stack gap="md">
        <Text size="sm">
          {t(
            "redact.manual.saveWarning.body",
            "This can't be undone. The content under your redactions will be permanently removed from this PDF.",
          )}
        </Text>
        <Text size="sm">
          {t(
            "redact.manual.saveWarning.recovery",
            "The only way to get the unredacted file back is from its version history.",
          )}
        </Text>
        <Group justify="flex-end" gap="sm">
          <Button
            variant="secondary"
            accent="neutral"
            data-autofocus
            onClick={onCancel}
          >
            {t("cancel", "Cancel")}
          </Button>
          <Button
            accent="danger"
            onClick={onConfirm}
            data-testid="redaction-save-confirm"
          >
            {t("redact.manual.save", "Save")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
