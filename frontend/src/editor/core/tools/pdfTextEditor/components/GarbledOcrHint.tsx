import { useState } from "react";
import { Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import LanguagePicker from "@editor/components/tools/ocr/LanguagePicker";
import { Button } from "@editor/ui/Button";

export interface GarbledOcrHintProps {
  count: number;
  onRunOcr: (languages: string[]) => void;
  ocrRunning: boolean;
  disabled: boolean;
  /** OCR already read the pages afresh and they still came out garbled. */
  reread?: boolean;
}

/** Offers a fresh OCR read, in a chosen language, for pages whose recognised text reads as nonsense. */
export function GarbledOcrHint({
  count,
  onRunOcr,
  ocrRunning,
  disabled,
  reread = false,
}: GarbledOcrHintProps) {
  const { t } = useTranslation();
  const [languages, setLanguages] = useState<string[]>([]);
  return (
    <Stack gap={6} align="stretch" data-testid="pdf-editor-garbled-ocr-hint">
      <Text size="xs" c="dimmed" ta="center">
        {reread
          ? t("pdfTextEditor.inspector.stillGarbledOcrHint", {
              count,
              defaultValue_one:
                "This page still reads as garbled after OCR. The scan may be too blurred or low resolution to read. If the page is in another language, choose it and try again.",
              defaultValue_other:
                "{{count}} pages still read as garbled after OCR. The scans may be too blurred or low resolution to read. If the pages are in another language, choose it and try again.",
            })
          : t("pdfTextEditor.inspector.garbledOcrHint", {
              count,
              defaultValue_one:
                "This page's recognised text looks garbled. It may have been read upside down, in the wrong language or from a noisy scan. Run OCR again to read it afresh.",
              defaultValue_other:
                "{{count}} pages have recognised text that looks garbled. They may have been read upside down, in the wrong language or from a noisy scan. Run OCR again to read them afresh.",
            })}
      </Text>
      <LanguagePicker
        value={languages}
        onChange={setLanguages}
        label={t("pdfTextEditor.inspector.ocrLanguage", "Language on the page")}
        disabled={disabled || ocrRunning}
      />
      <Button
        size="sm"
        variant="secondary"
        onClick={() => onRunOcr(languages)}
        loading={ocrRunning}
        disabled={disabled}
        data-testid="pdf-editor-garbled-ocr-run"
      >
        {t("pdfTextEditor.inspector.runOcrAgain", "Run OCR again")}
      </Button>
    </Stack>
  );
}
