import { useCallback, useMemo } from "react";
import {
  Alert,
  Divider,
  Group,
  Loader,
  Menu,
  Stack,
  Text,
} from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { useTranslation } from "react-i18next";
import type { SignatureValidationReportEntry } from "@editor/types/validateSignature";
import type { ValidateSignatureOperationHook } from "@editor/hooks/tools/validateSignature/useValidateSignatureOperation";
import { SignatureFileList } from "@editor/components/tools/validateSignature/SignatureFileList";
import { SuggestedToolsSection } from "@editor/components/tools/shared/SuggestedToolsSection";
import { downloadFile } from "@editor/services/downloadService";

interface ValidateSignatureResultsProps {
  operation: ValidateSignatureOperationHook;
  results: SignatureValidationReportEntry[];
  isLoading: boolean;
  errorMessage: string | null;
  reportAvailable?: boolean;
}

const findFileByExtension = (files: File[], extension: string) => {
  return files.find((file) => file.name.toLowerCase().endsWith(extension));
};

const ValidateSignatureResults = ({
  operation,
  results,
  isLoading,
  errorMessage,
}: ValidateSignatureResultsProps) => {
  const { t } = useTranslation();

  const pdfFile = useMemo(
    () => findFileByExtension(operation.files, ".pdf"),
    [operation.files],
  );
  const csvFile = useMemo(
    () => findFileByExtension(operation.files, ".csv"),
    [operation.files],
  );
  const jsonFile = useMemo(
    () => findFileByExtension(operation.files, ".json"),
    [operation.files],
  );

  const handleDownload = useCallback((file: File) => {
    void downloadFile({ data: file, filename: file.name });
  }, []);

  // Show the big loader only while we're still waiting for the first results.
  if (isLoading && results.length === 0) {
    return (
      <Group justify="center" gap="sm" py="md">
        <Loader size="sm" />
        <Text>
          {t("validateSignature.processing", "Validating signatures...")}
        </Text>
      </Group>
    );
  }

  if (!isLoading && results.length === 0) {
    return (
      <Alert
        color="gray"
        variant="light"
        title={t("validateSignature.results", "Validation Results")}
      >
        <Text size="sm">
          {t(
            "validateSignature.noResults",
            "Run the validation to generate a report.",
          )}
        </Text>
      </Alert>
    );
  }

  return (
    <Stack gap="md">
      {/* While results are visible but background work continues (e.g. generating files),
          show a light inline indicator without blocking downloads UI. */}
      {isLoading && results.length > 0 && (
        <Group justify="center" gap="xs">
          <Loader size="xs" />
          <Text size="sm">
            {t("validateSignature.finalizing", "Preparing downloads...")}
          </Text>
        </Group>
      )}
      {errorMessage && (
        <Alert color="yellow" variant="light">
          <Text size="sm">{errorMessage}</Text>
        </Alert>
      )}

      <SignatureFileList results={results} />

      <Divider />

      <Stack gap="xs">
        <Button.Group style={{ width: "100%" }}>
          <Button
            onClick={() => pdfFile && handleDownload(pdfFile)}
            disabled={!pdfFile}
            style={{ flex: 1 }}
          >
            {t("validateSignature.downloadPdf", "Download PDF Report")}
          </Button>
          <Menu
            position="bottom-end"
            shadow="md"
            withinPortal
            withInitialFocusPlaceholder={false}
          >
            <Menu.Target>
              <Button
                disabled={!csvFile && !jsonFile}
                aria-label={t(
                  "validateSignature.report.otherFormats",
                  "Other formats",
                )}
                px="sm"
              >
                <Icon name="chevron-down" size={16} />
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                disabled={!csvFile}
                onClick={() => csvFile && handleDownload(csvFile)}
              >
                {t("validateSignature.downloadCsv", "Download CSV")}
              </Menu.Item>
              <Menu.Item
                disabled={!jsonFile}
                onClick={() => jsonFile && handleDownload(jsonFile)}
              >
                {t("validateSignature.downloadJson", "Download JSON")}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Button.Group>
        {!pdfFile && (
          <Text size="xs" c="dimmed">
            {t(
              "validateSignature.report.noPdf",
              "PDF report will be available after a successful validation.",
            )}
          </Text>
        )}
      </Stack>

      <SuggestedToolsSection />
    </Stack>
  );
};

export default ValidateSignatureResults;
