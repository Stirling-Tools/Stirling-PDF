import { useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  Stack,
  Group,
  Textarea,
  TextInput,
  Select,
  Text,
  Divider,
  Paper,
  Box,
} from "@mantine/core";
import { Button } from "@editor/ui/Button";
import {
  AddStampParameters,
  DEFAULT_QR_SIZE,
  isQrContentWithinLimit,
} from "@editor/components/tools/addStamp/useAddStampParameters";
import ButtonSelector from "@editor/components/shared/ButtonSelector";
import { infoLabelProps } from "@editor/components/tools/shared/infoLabel";
import { StampVariablePicker } from "@editor/components/tools/addStamp/StampVariablePicker";
import { getDefaultFontSizeForAlphabet } from "@editor/components/tools/addStamp/StampPreviewUtils";
import { useFileWithUrl } from "@editor/hooks/useFileWithUrl";
import { Z_INDEX_AUTOMATE_DROPDOWN } from "@editor/styles/zIndex";
import { alphabetOptions } from "@editor/constants/addWatermarkConstants";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

const STAMP_TEMPLATES = [
  {
    id: "page-numbers",
    name: "Page Numbers",
    text: "Page @page_number of @total_pages",
    position: 8, // bottom center
  },
  {
    id: "draft",
    name: "Draft Watermark",
    text: "DRAFT - @date",
    position: 5, // center
  },
  {
    id: "doc-info",
    name: "Document Info",
    text: "@filename\nCreated: @date{dd MMM yyyy}",
    position: 7, // bottom left
  },
  {
    id: "legal-footer",
    name: "Legal Footer",
    text: "© @year - All Rights Reserved\n@filename - Page @page_number",
    position: 8, // bottom center
  },
  {
    id: "european-date",
    name: "European Date (DD/MM/YYYY)",
    text: "@date{dd/MM/yyyy}",
    position: 9, // bottom right
  },
  {
    id: "timestamp",
    name: "Timestamp",
    text: "@date{dd/MM/yyyy HH:mm}",
    position: 9, // bottom right
  },
];

const resolveVariablesForPreview = (
  text: string,
  filename?: string,
): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");

  const ESCAPED_AT_PLACEHOLDER = "\uE000ESCAPED_AT\uE000";
  let result = text.replace(/@@/g, ESCAPED_AT_PLACEHOLDER);

  const actualFilename = filename || "sample-document.pdf";
  const filenameWithoutExt = actualFilename.includes(".")
    ? actualFilename.substring(0, actualFilename.lastIndexOf("."))
    : actualFilename;

  const sampleData: Record<string, string> = {
    "@datetime": `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    "@date": `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    "@time": `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    "@year": String(now.getFullYear()),
    "@month": pad(now.getMonth() + 1),
    "@day": pad(now.getDate()),
    // Page info - cannot be previewed, show placeholder
    "@page_number": "?",
    "@page": "?",
    "@total_pages": "?",
    "@page_count": "?",
    // Filename - use actual file if provided
    "@filename": filenameWithoutExt,
    "@filename_full": actualFilename,
    // Metadata - cannot be read from PDF in frontend, show placeholder
    "@author": "?",
    "@title": "?",
    "@subject": "?",
    // UUID - will be random each time
    "@uuid": "????????",
  };

  result = result.replace(/@date\{([^}]+)\}/g, (match, format) => {
    try {
      return format
        .replace(/yyyy/g, String(now.getFullYear()))
        .replace(/yy/g, String(now.getFullYear()).slice(-2))
        .replace(/MMMM/g, now.toLocaleString("default", { month: "long" }))
        .replace(/MMM/g, now.toLocaleString("default", { month: "short" }))
        .replace(/MM/g, pad(now.getMonth() + 1))
        .replace(/dd/g, pad(now.getDate()))
        .replace(/HH/g, pad(now.getHours()))
        .replace(/hh/g, pad(now.getHours() % 12 || 12))
        .replace(/mm/g, pad(now.getMinutes()))
        .replace(/ss/g, pad(now.getSeconds()));
    } catch {
      return match;
    }
  });

  Object.entries(sampleData).forEach(([key, value]) => {
    result = result.split(key).join(value);
  });

  result = result.replace(new RegExp(ESCAPED_AT_PLACEHOLDER, "g"), "@");

  result = result.replace(/\\n/g, "\n");

  return result;
};

const StampTextPreview = ({
  stampText,
  filename,
}: {
  stampText: string;
  filename?: string;
}) => {
  const { t } = useTranslation();

  const resolvedText = useMemo(() => {
    if (!stampText.trim()) return "";
    return resolveVariablesForPreview(stampText, filename);
  }, [stampText, filename]);

  if (!stampText.trim()) return null;

  return (
    <Paper p="xs" withBorder bg="var(--mantine-color-default)">
      <Text size="xs" c="dimmed" mb={4}>
        {t("AddStampRequest.preview", "Preview:")}
      </Text>
      <Text
        size="sm"
        className={privateContentClassName}
        style={{
          whiteSpace: "pre-wrap",
          fontFamily: "monospace",
          wordBreak: "break-word",
        }}
      >
        {resolvedText}
      </Text>
    </Paper>
  );
};

interface StampSetupSettingsProps {
  parameters: AddStampParameters;
  onParameterChange: <K extends keyof AddStampParameters>(
    key: K,
    value: AddStampParameters[K],
  ) => void;
  disabled?: boolean;
  filename?: string;
}

const StampSetupSettings = ({
  parameters,
  onParameterChange,
  disabled = false,
  filename,
}: StampSetupSettingsProps) => {
  const { t } = useTranslation();
  const stampTextCaret = useRef<{ start: number; end: number } | null>(null);
  const customFontInputRef = useRef<HTMLInputElement | null>(null);
  const [customFontError, setCustomFontError] = useState<string | null>(null);
  const stampImageWithUrl = useFileWithUrl(
    parameters.stampType === "image" ? (parameters.stampImage ?? null) : null,
  );

  const rememberCaret = (textarea: HTMLTextAreaElement) => {
    stampTextCaret.current = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    };
  };

  // At the caret the field last had, or at the end before it has had one.
  const insertVariable = (token: string) => {
    const text = parameters.stampText;
    const caret = stampTextCaret.current;
    const start = Math.min(caret?.start ?? text.length, text.length);
    const end = Math.min(caret?.end ?? text.length, text.length);
    onParameterChange(
      "stampText",
      text.slice(0, start) + token + text.slice(end),
    );
    const after = start + token.length;
    stampTextCaret.current = { start: after, end: after };
  };

  return (
    <Stack gap="md">
      <TextInput
        {...infoLabelProps(
          t("AddStampRequest.pagesToStamp", "Pages to Stamp"),
          t(
            "AddStampRequest.pagesToStampInfo",
            "Comma-separated page numbers or ranges, such as 1,3,5-8, or a function such as 2n+1.",
          ),
        )}
        value={parameters.pageNumbers}
        onChange={(e) =>
          onParameterChange("pageNumbers", e.currentTarget.value)
        }
        disabled={disabled}
      />
      <Divider />
      <ButtonSelector
        label={t("AddStampRequest.stampType", "Stamp Type")}
        value={parameters.stampType}
        onChange={(v: "text" | "image" | "qr") => {
          onParameterChange("stampType", v);
          if (v === "qr" && parameters.fontSize < DEFAULT_QR_SIZE) {
            onParameterChange("fontSize", DEFAULT_QR_SIZE);
          }
        }}
        options={[
          { value: "text", label: t("watermark.type.1", "Text") },
          { value: "image", label: t("watermark.type.2", "Image") },
          { value: "qr", label: t("AddStampRequest.qrCode", "QR Code") },
        ]}
        disabled={disabled}
      />

      {parameters.stampType === "text" && (
        <>
          {/* Template Selector - always shows placeholder, doesn't persist selection */}
          <Select
            label={t("AddStampRequest.useTemplate", "Use Template")}
            placeholder={t(
              "AddStampRequest.selectTemplate",
              "Select a template...",
            )}
            value={null}
            data={STAMP_TEMPLATES.map((template) => ({
              value: template.id,
              label: t(
                `AddStampRequest.template.${template.id}`,
                template.name,
              ),
            }))}
            onChange={(value) => {
              const template = STAMP_TEMPLATES.find((t) => t.id === value);
              if (template) {
                stampTextCaret.current = null;
                onParameterChange("stampText", template.text);
                onParameterChange(
                  "position",
                  template.position as AddStampParameters["position"],
                );
              }
            }}
            clearable
            disabled={disabled}
            comboboxProps={{
              withinPortal: true,
              zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
            }}
          />

          <Box pos="relative">
            <Textarea
              {...infoLabelProps(
                t("AddStampRequest.stampText", "Stamp Text"),
                <Trans
                  i18nKey="AddStampRequest.stampTextInfo"
                  defaults="Printed on every stamped page. Words starting with @, such as <code>@page_number</code>, are filled in when the stamp is applied. Type <code>\n</code> for a new line and <code>@@</code> for a literal @."
                  components={{ code: <code /> }}
                />,
              )}
              value={parameters.stampText}
              className={privateContentClassName}
              onChange={(e) => {
                rememberCaret(e.currentTarget);
                onParameterChange("stampText", e.currentTarget.value);
              }}
              onSelect={(e) => rememberCaret(e.currentTarget)}
              autosize
              minRows={2}
              disabled={disabled}
            />
            <StampVariablePicker
              onInsert={insertVariable}
              onUseExample={(text) => {
                stampTextCaret.current = null;
                onParameterChange("stampText", text);
              }}
              disabled={disabled}
            />
          </Box>

          {/* Live Preview */}
          <StampTextPreview
            stampText={parameters.stampText}
            filename={filename}
          />

          <Select
            label={t("AddStampRequest.alphabet", "Alphabet")}
            description={
              parameters.customFont
                ? t(
                    "AddStampRequest.alphabetDisabledByCustomFont",
                    "Overridden by custom font",
                  )
                : undefined
            }
            value={parameters.alphabet}
            onChange={(v) => {
              const nextAlphabet =
                (v as AddStampParameters["alphabet"]) || "roman";
              onParameterChange("alphabet", nextAlphabet);
              const nextDefault = getDefaultFontSizeForAlphabet(nextAlphabet);
              onParameterChange("fontSize", nextDefault);
            }}
            data={alphabetOptions.map((option) => ({
              value: option.value,
              label: t(option.labelKey, option.label),
            }))}
            disabled={disabled || Boolean(parameters.customFont)}
            comboboxProps={{
              withinPortal: true,
              zIndex: Z_INDEX_AUTOMATE_DROPDOWN,
            }}
          />

          <Stack gap="xs">
            <Text size="sm" fw={500}>
              {t("AddStampRequest.customFont", "Custom Font (.ttf)")}
            </Text>
            <input
              ref={customFontInputRef}
              type="file"
              accept=".ttf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size === 0) {
                  if (customFontInputRef.current) {
                    customFontInputRef.current.value = "";
                  }
                  setCustomFontError(
                    t(
                      "AddStampRequest.emptyCustomFontError",
                      "Selected font file is empty. Please choose a valid .ttf font file.",
                    ),
                  );
                  return;
                }
                setCustomFontError(null);
                onParameterChange("customFont", file);
              }}
              disabled={disabled}
              style={{ display: "none" }}
              id="stamp-custom-font-input"
            />
            <Button
              variant="secondary"
              as="label"
              htmlFor="stamp-custom-font-input"
              disabled={disabled}
            >
              {t("AddStampRequest.chooseCustomFont", "Choose Font File")}
            </Button>
            {customFontError && (
              <Text size="xs" c="red" role="alert">
                {customFontError}
              </Text>
            )}
            {parameters.customFont && (
              <Group
                justify="space-between"
                gap="xs"
                className={privateContentClassName}
              >
                <Text size="xs" c="dimmed" truncate>
                  {parameters.customFont.name}
                </Text>
                <Button
                  variant="subtle"
                  size="xs"
                  disabled={disabled}
                  onClick={() => {
                    if (customFontInputRef.current) {
                      customFontInputRef.current.value = "";
                    }
                    setCustomFontError(null);
                    onParameterChange("customFont", undefined);
                  }}
                >
                  {t("clear", "Clear")}
                </Button>
              </Group>
            )}
          </Stack>
        </>
      )}

      {parameters.stampType === "qr" && (
        <Textarea
          {...infoLabelProps(
            t("AddStampRequest.qrContent", "QR Code Content"),
            t(
              "AddStampRequest.qrContentDescription",
              "Text or link to encode. Dynamic variables such as @filename and @page_number are supported.",
            ),
          )}
          value={parameters.stampText}
          className={privateContentClassName}
          onChange={(e) =>
            onParameterChange("stampText", e.currentTarget.value)
          }
          error={
            isQrContentWithinLimit(parameters.stampText)
              ? undefined
              : t(
                  "AddStampRequest.qrContentTooLong",
                  "Too long to fit in a QR code. Shorten the content.",
                )
          }
          autosize
          minRows={2}
          disabled={disabled}
        />
      )}

      {parameters.stampType === "image" && (
        <Stack gap="xs">
          <input
            type="file"
            accept=".png,.jpg,.jpeg,.gif,.bmp,.tiff,.tif,.webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onParameterChange("stampImage", file);
            }}
            disabled={disabled}
            style={{ display: "none" }}
            id="stamp-image-input"
          />
          <Button
            variant="secondary"
            as="label"
            htmlFor="stamp-image-input"
            disabled={disabled}
          >
            {t("chooseFile", "Choose File")}
          </Button>
          {parameters.stampImage && stampImageWithUrl && (
            <Stack gap="xs" className={privateContentClassName}>
              <img
                src={stampImageWithUrl.url}
                alt={t(
                  "AddStampRequest.selectedImageAlt",
                  "Selected stamp image",
                )}
                className="max-h-24 w-full object-contain border border-gray-200 rounded bg-gray-50"
              />
              <Text size="xs" c="dimmed">
                {parameters.stampImage.name}
              </Text>
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
};

export default StampSetupSettings;
