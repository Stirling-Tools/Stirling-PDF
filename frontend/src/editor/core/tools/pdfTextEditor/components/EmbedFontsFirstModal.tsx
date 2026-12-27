import { memo } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Modal } from "@editor/ui/Modal";
import { Z_INDEX_OVER_REVIEW } from "@editor/styles/zIndex";

interface Props {
  opened: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asks before auto-tag embeds fonts, which saves the file and clears undo history. */
export const EmbedFontsFirstModal = memo(function EmbedFontsFirstModal({
  opened,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useTranslation();
  return (
    <Modal
      open={opened}
      onClose={onCancel}
      title={t(
        "pdfTextEditor.embedFontsFirst.title",
        "Save before auto-tagging?",
      )}
      width="sm"
      zIndex={Z_INDEX_OVER_REVIEW}
      footer={
        <>
          <Button
            variant="secondary"
            accent="neutral"
            onClick={onCancel}
            data-testid="pdf-editor-embed-fonts-cancel"
          >
            {t("pdfTextEditor.embedFontsFirst.cancel", "Cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={onConfirm}
            data-testid="pdf-editor-embed-fonts-confirm"
          >
            {t("pdfTextEditor.embedFontsFirst.confirm", "Save and auto-tag")}
          </Button>
        </>
      }
    >
      <Text size="sm" data-testid="pdf-editor-embed-fonts-modal">
        {t(
          "pdfTextEditor.embedFontsFirst.body",
          "This file contains non-embedded fonts. In order to embed the fonts and tag the document, it must be saved first. Is that okay?",
        )}
      </Text>
    </Modal>
  );
});
