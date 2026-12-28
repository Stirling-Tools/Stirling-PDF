import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import EmbedPdfViewer from "@editor/components/viewer/EmbedPdfViewer";
import { ArchiveViewer } from "@editor/components/viewer/nonpdf/ArchiveViewer";
import { ComicViewer } from "@editor/components/viewer/nonpdf/ComicViewer";
import { ConvertedPreview } from "@editor/components/viewer/nonpdf/ConvertedPreview";
import { CsvViewer } from "@editor/components/viewer/nonpdf/CsvViewer";
import { HtmlViewer } from "@editor/components/viewer/nonpdf/HtmlViewer";
import { ImageViewer } from "@editor/components/viewer/nonpdf/ImageViewer";
import { JsonViewer } from "@editor/components/viewer/nonpdf/JsonViewer";
import { SpreadsheetViewer } from "@editor/components/viewer/nonpdf/SpreadsheetViewer";
import { TextViewer } from "@editor/components/viewer/nonpdf/TextViewer";
import { ViewerMessage } from "@editor/components/viewer/nonpdf/ViewerMessage";
import {
  ConvertToPdfContext,
  ViewerToolbar,
} from "@editor/components/viewer/nonpdf/ViewerToolbar";
import { XmlViewer } from "@editor/components/viewer/nonpdf/XmlViewer";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { CONVERT_SUPPORTED_FORMATS } from "@editor/constants/convertSupportedFornats";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import {
  detectFileExtension,
  detectNonPdfFileType,
  formatFileSize,
  isPdfFile,
} from "@editor/utils/fileUtils";

export interface ViewerProps {
  onClose?: () => void;
  previewFile?: File | null;
}

function FileContent({ file }: { file: File }) {
  const { t } = useTranslation();
  switch (detectNonPdfFileType(file)) {
    case "image":
      return <ImageViewer file={file} fileName={file.name} />;
    case "csv":
      return <CsvViewer file={file} isTsv={/\.tsv$/i.test(file.name)} />;
    case "spreadsheet":
      return <SpreadsheetViewer file={file} />;
    case "json":
      return <JsonViewer file={file} />;
    case "xml":
      return <XmlViewer file={file} />;
    case "markdown":
      return <TextViewer file={file} isMarkdown />;
    case "text":
      return <TextViewer file={file} isMarkdown={false} />;
    case "html":
      return <HtmlViewer file={file} />;
    case "comic":
      return <ComicViewer file={file} />;
    case "document":
      return <ConvertedPreview file={file} />;
    case "archive":
      return <ArchiveViewer file={file} renderEntry={renderArchiveEntry} />;
    default:
      return (
        <div className="nonpdf-view">
          <ViewerToolbar info={formatFileSize(file.size)} />
          <ViewerMessage
            title={t(
              "viewer.nonPdf.previewUnavailable",
              "Preview not available for this file type",
            )}
          />
        </div>
      );
  }
}

function renderArchiveEntry(entry: File) {
  return isPdfFile(entry) ? (
    <div style={{ flex: 1, minHeight: 0 }}>
      <EmbedPdfViewer previewFile={entry} viewOnly />
    </div>
  ) : (
    <FileContent file={entry} />
  );
}

export function NonPdfViewer({ file }: { file: File }) {
  const { handleToolSelect, toolAvailability } = useToolWorkflow();
  // Convert's list also names legacy formats the backend rejects, so a file the
  // viewer cannot open gets no button.
  const canConvert =
    toolAvailability["convert"]?.available === true &&
    detectNonPdfFileType(file) !== "unknown" &&
    CONVERT_SUPPORTED_FORMATS.includes(detectFileExtension(file.name));
  const openConvert = useCallback(
    () => handleToolSelect("convert"),
    [handleToolSelect],
  );

  return (
    <div className={`nonpdf-view ${privateContentClassName}`}>
      <ConvertToPdfContext.Provider value={canConvert ? openConvert : null}>
        <FileContent file={file} />
      </ConvertToPdfContext.Provider>
    </div>
  );
}
