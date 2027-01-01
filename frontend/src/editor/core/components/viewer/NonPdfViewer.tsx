import { useCallback, useContext } from "react";
import { useTranslation } from "react-i18next";
import { CsvViewer } from "@editor/components/viewer/nonpdf/CsvViewer";
import { HtmlViewer } from "@editor/components/viewer/nonpdf/HtmlViewer";
import { ImageViewer } from "@editor/components/viewer/nonpdf/ImageViewer";
import { JsonViewer } from "@editor/components/viewer/nonpdf/JsonViewer";
import { TextViewer } from "@editor/components/viewer/nonpdf/TextViewer";
import { ViewerMessage } from "@editor/components/viewer/nonpdf/ViewerMessage";
import {
  ConvertToPdfContext,
  ViewerToolbar,
} from "@editor/components/viewer/nonpdf/ViewerToolbar";
import { XmlViewer } from "@editor/components/viewer/nonpdf/XmlViewer";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import { CONVERSION_MATRIX } from "@editor/constants/convertConstants";
import { CONVERT_SUPPORTED_FORMATS } from "@editor/constants/convertSupportedFornats";
import { ShowToolPanelContext } from "@editor/contexts/ShowToolPanelContext";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import {
  detectFileExtension,
  detectNonPdfFileType,
  formatFileSize,
} from "@editor/utils/fileUtils";

export interface ViewerProps {
  onClose?: () => void;
  previewFile?: File | null;
}

function FileContent({ file }: { file: File }) {
  const { t } = useTranslation();
  switch (detectNonPdfFileType(file)) {
    case "image":
      return (
        <>
          <ViewerToolbar info={formatFileSize(file.size)} />
          <ImageViewer file={file} fileName={file.name} />
        </>
      );
    case "csv":
      return <CsvViewer file={file} isTsv={/\.tsv$/i.test(file.name)} />;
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

export function NonPdfViewer({ file }: { file: File }) {
  const { handleToolSelect, toolAvailability } = useToolWorkflow();
  const extension = detectFileExtension(file.name);
  // Convert's list also names legacy formats the backend rejects, so a file the
  // viewer cannot open needs a conversion of its own to get the button.
  const canConvert =
    toolAvailability["convert"]?.available === true &&
    (extension in CONVERSION_MATRIX ||
      (detectNonPdfFileType(file) !== "unknown" &&
        CONVERT_SUPPORTED_FORMATS.includes(extension)));
  const showToolPanel = useContext(ShowToolPanelContext);
  const openConvert = useCallback(() => {
    handleToolSelect("convert");
    showToolPanel();
  }, [handleToolSelect, showToolPanel]);

  return (
    <div className={`nonpdf-view ${privateContentClassName}`}>
      <ConvertToPdfContext.Provider value={canConvert ? openConvert : null}>
        <FileContent file={file} />
      </ConvertToPdfContext.Provider>
    </div>
  );
}
