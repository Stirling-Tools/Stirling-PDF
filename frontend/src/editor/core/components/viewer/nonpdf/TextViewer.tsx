import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { formatFileSize } from "@editor/utils/fileUtils";
import { CodeView } from "@editor/components/viewer/nonpdf/CodeView";
import { CopyTextButton } from "@editor/components/viewer/nonpdf/CopyTextButton";
import { renderMarkdown } from "@editor/components/viewer/nonpdf/MarkdownRenderer";
import { readTextFile } from "@editor/components/viewer/nonpdf/readTextFile";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";

interface TextViewerProps {
  file: File;
  isMarkdown: boolean;
}

type MarkdownMode = "preview" | "source";

export function TextViewer({ file, isMarkdown }: TextViewerProps) {
  const { t } = useTranslation();
  const content = useFileContent(file, readTextFile);
  const [mode, setMode] = useState<MarkdownMode>("preview");

  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  const text = content.data;
  if (!isMarkdown) return <CodeView text={text} fileSize={file.size} />;

  const controls = (
    <SegmentedControl<MarkdownMode>
      size="xs"
      value={mode}
      onChange={setMode}
      ariaLabel={t("viewer.nonPdf.layout", "Layout")}
      options={[
        { value: "preview", label: t("viewer.nonPdf.preview", "Preview") },
        { value: "source", label: t("viewer.nonPdf.source", "Source") },
      ]}
    />
  );
  if (mode === "source") {
    return <CodeView text={text} fileSize={file.size} controls={controls} />;
  }
  return (
    <div className="nonpdf-view">
      <ViewerToolbar info={formatFileSize(file.size)}>
        {controls}
        <CopyTextButton text={text} />
      </ViewerToolbar>
      {text.trim() === "" ? (
        <ViewerMessage title={t("viewer.nonPdf.emptyFile", "Empty file")} />
      ) : (
        <div
          className="nonpdf-markdown"
          tabIndex={0}
          role="region"
          aria-label={t("viewer.nonPdf.fileContents", "File contents")}
        >
          <div className="nonpdf-markdown__sheet">{renderMarkdown(text)}</div>
        </div>
      )}
    </div>
  );
}
