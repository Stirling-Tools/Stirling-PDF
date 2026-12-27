import { useTranslation } from "react-i18next";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { Stack, Paper, Group, MultiSelect } from "@mantine/core";
import PendingBadge from "@editor/components/shared/config/PendingBadge";
import { Z_INDEX_OVER_CONFIG_MODAL } from "@editor/styles/zIndex";
import type { EndpointsCardProps } from "@editor/components/shared/config/configSections/server/serverCardProps";

// Complete list of all endpoints from frontend tool registry (alphabetical)
const commonEndpoints = [
  "add-attachments",
  "add-image",
  "add-page-numbers",
  "add-password",
  "add-stamp",
  "add-watermark",
  "adjust-contrast",
  "auto-redact",
  "auto-rename",
  "auto-rotate-pdf",
  "auto-split-pdf",
  "automate",
  "booklet-imposition",
  "cbr-to-pdf",
  "cert-sign",
  "compare",
  "compress-pdf",
  "create-portfolio",
  "crop",
  "dev-airgapped-docs",
  "dev-api-docs",
  "dev-folder-scanning-docs",
  "dev-sso-guide-docs",
  "edit-table-of-contents",
  "eml-to-pdf",
  "extract-image-scans",
  "extract-images",
  "file-to-pdf",
  "flatten",
  "form-fill",
  "get-info-on-pdf",
  "handleData",
  "html-to-pdf",
  "img-to-pdf",
  "markdown-to-pdf",
  "merge-pdfs",
  "multi-page-layout",
  "multi-tool",
  "ocr-pdf",
  "overlay-pdf",
  "overlay-pdfs",
  "pdf-to-csv",
  "pdf-to-xlsx",
  "pdf-to-epub",
  "pdf-to-html",
  "pdf-to-img",
  "pdf-to-markdown",
  "pdf-to-pdfa",
  "pdf-to-presentation",
  "pdf-to-rtf",
  "pdf-to-single-page",
  "pdf-to-text",
  "pdf-to-word",
  "pdf-to-xml",
  "pipeline",
  "rearrange-pages",
  "remove-annotations",
  "remove-blanks",
  "remove-cert-sign",
  "remove-image-pdf",
  "remove-pages",
  "remove-password",
  "repair",
  "replace-invert-cmyk",
  "replace-invert-pdf",
  "rotate-pdf",
  "sanitize-pdf",
  "scale-pages",
  "scanner-effect",
  "show-javascript",
  "sign",
  "split-by-size-or-count",
  "split-for-poster-print",
  "split-pages",
  "split-pdf-by-chapters",
  "split-pdf-by-sections",
  "text-editor-pdf",
  "unlock-pdf-forms",
  "update-metadata",
  "validate-signature",
  "view-pdf",
];

// Complete list of functional and tool groups from EndpointConfiguration.java
const commonGroups = [
  // Functional Groups
  "PageOps",
  "Convert",
  "Security",
  "Other",
  "Advance",
  "Automation",
  "DeveloperTools",
  "DeveloperDocs",
  // Tool Groups
  "CLI",
  "Python",
  "Java",
  "Javascript",
  "qpdf",
  "Ghostscript",
  "LineArt",
  "tesseract",
  "OCRmyPDF",
  "FFmpeg",
  "veraPDF",
  "rar",
];

/** Which endpoints and endpoint groups the server refuses to expose. */
export function EndpointManagementCard({
  settings,
  setSettings,
  isFieldPending,
  loginEnabled,
}: EndpointsCardProps) {
  const { t } = useTranslation();

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <div>
          <MultiSelect
            label={
              <Group gap="xs">
                <span>
                  {t(
                    "admin.settings.endpoints.toRemove.label",
                    "Disabled Endpoints",
                  )}
                </span>
                <PendingBadge show={isFieldPending("toRemove")} />
                <InfoTooltip
                  label={t(
                    "admin.settings.endpoints.toRemove.description",
                    "Select individual endpoints to disable",
                  )}
                />
              </Group>
            }
            value={settings.toRemove || []}
            onChange={(value) => {
              if (!loginEnabled) return;
              setSettings({ ...settings, toRemove: value });
            }}
            data={commonEndpoints.map((endpoint) => ({
              value: endpoint,
              label: endpoint,
            }))}
            searchable
            clearable
            placeholder={t(
              "admin.settings.endpoints.toRemove.placeholder",
              "Select endpoints to disable",
            )}
            comboboxProps={{
              withinPortal: true,
              zIndex: Z_INDEX_OVER_CONFIG_MODAL,
            }}
            disabled={!loginEnabled}
          />
        </div>

        <div>
          <MultiSelect
            label={
              <Group gap="xs">
                <span>
                  {t(
                    "admin.settings.endpoints.groupsToRemove.label",
                    "Disabled Endpoint Groups",
                  )}
                </span>
                <PendingBadge show={isFieldPending("groupsToRemove")} />
                <InfoTooltip
                  label={t(
                    "admin.settings.endpoints.groupsToRemove.description",
                    "Select endpoint groups to disable",
                  )}
                />
              </Group>
            }
            value={settings.groupsToRemove || []}
            onChange={(value) => {
              if (!loginEnabled) return;
              setSettings({ ...settings, groupsToRemove: value });
            }}
            data={commonGroups.map((group) => ({
              value: group,
              label: group,
            }))}
            searchable
            clearable
            placeholder={t(
              "admin.settings.endpoints.groupsToRemove.placeholder",
              "Select groups to disable",
            )}
            comboboxProps={{
              withinPortal: true,
              zIndex: Z_INDEX_OVER_CONFIG_MODAL,
            }}
            disabled={!loginEnabled}
          />
        </div>
      </Stack>
    </Paper>
  );
}
