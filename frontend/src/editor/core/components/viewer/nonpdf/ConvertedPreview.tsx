import { useCallback, useEffect, useState, type ReactNode } from "react";
import { isCancel } from "axios";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import EmbedPdfViewer from "@editor/components/viewer/EmbedPdfViewer";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";
import { useEndpointEnabled } from "@editor/hooks/useEndpointConfig";
import { convertProcessor } from "@editor/hooks/tools/convert/useConvertOperation";
import { defaultParameters } from "@editor/hooks/tools/convert/useConvertParameters";
import { getEndpointName } from "@editor/utils/convertUtils";
import { detectFileExtension, formatFileSize } from "@editor/utils/fileUtils";

/** Keyed on the file, so going back to one does not convert it again. */
const convertedFiles = new WeakMap<File, File>();

async function convertForPreview(
  file: File,
  signal: AbortSignal,
): Promise<File> {
  const cached = convertedFiles.get(file);
  if (cached) return cached;
  const { files } = await convertProcessor(
    {
      ...defaultParameters,
      fromExtension: detectFileExtension(file.name),
      toExtension: "pdf",
      ebookOptions: {
        includeTableOfContents: true,
        includePageNumbers: false,
        optimizeForEbook: false,
      },
    },
    [file],
    { suppressErrorToast: true, signal },
  );
  const converted = files[0];
  if (!converted) throw new Error("The conversion returned no document");
  convertedFiles.set(file, converted);
  return converted;
}

interface ConvertedPreviewProps {
  file: File;
  controls?: ReactNode;
  /** Runs with the PDF each time it is shown. Must be stable. */
  onConverted?: (pdf: File) => Promise<void>;
}

/**
 * Shows a format the browser cannot lay out by having the backend convert it to
 * PDF. The PDF is only for viewing: it never joins the workspace, so the viewer
 * runs without its editing tools.
 */
export function ConvertedPreview({
  file,
  controls,
  onConverted,
}: ConvertedPreviewProps) {
  const { t } = useTranslation();
  const endpoint = getEndpointName(detectFileExtension(file.name), "pdf");
  const { enabled, loading } = useEndpointEnabled(endpoint);

  let body: ReactNode;
  if (loading) body = <ViewerLoading />;
  else if (enabled === false) {
    body = (
      <ViewerMessage
        title={t(
          "viewer.nonPdf.previewUnavailable",
          "Preview not available for this file type",
        )}
        description={t(
          "viewer.nonPdf.conversionDisabled",
          "Converting this format is turned off on your server.",
        )}
      />
    );
  } else body = <ConvertedDocument file={file} onConverted={onConverted} />;

  return (
    <div className="nonpdf-view">
      <ViewerToolbar
        info={t("viewer.nonPdf.previewOf", "{{format}} preview · {{size}}", {
          format: detectFileExtension(file.name).toUpperCase(),
          size: formatFileSize(file.size),
        })}
      >
        {controls}
      </ViewerToolbar>
      {body}
    </div>
  );
}

function ConvertedDocument({
  file,
  onConverted,
}: Pick<ConvertedPreviewProps, "file" | "onConverted">) {
  const { t } = useTranslation();
  const [attempt, setAttempt] = useState(0);
  const convert = useCallback(
    (source: File, signal: AbortSignal) => convertForPreview(source, signal),
    // A new identity is what makes useFileContent run again on retry.
    [attempt],
  );
  const content = useFileContent(file, convert);
  const converted = content.status === "ready" ? content.data : null;

  useEffect(() => {
    if (!converted || !onConverted) return;
    onConverted(converted).catch((error: unknown) =>
      console.warn(`Could not use the preview of ${file.name}:`, error),
    );
  }, [converted, onConverted, file.name]);

  if (content.status === "error" && !isCancel(content.error)) {
    return (
      <ViewerMessage
        icon="file-x"
        title={t(
          "viewer.nonPdf.previewFailed",
          "The preview could not be created",
        )}
        description={
          content.error instanceof Error ? content.error.message : undefined
        }
        actions={
          <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {t("common.retry", "Retry")}
          </Button>
        }
      />
    );
  }
  if (content.status !== "ready") {
    return (
      <ViewerLoading
        label={t("viewer.nonPdf.preparingPreview", "Preparing preview...")}
      />
    );
  }
  return (
    <div style={{ flex: 1, minHeight: 0 }} data-testid="converted-preview">
      <EmbedPdfViewer previewFile={content.data} viewOnly />
    </div>
  );
}
