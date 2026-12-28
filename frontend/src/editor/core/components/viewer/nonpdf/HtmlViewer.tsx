import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { InfoTooltip } from "@editor/ui/InfoTooltip";
import { useIsMobile } from "@editor/hooks/useIsMobile";
import { formatFileSize } from "@editor/utils/fileUtils";
import { BarButton } from "@editor/components/viewer/ViewerBarControls";
import { CodeView } from "@editor/components/viewer/nonpdf/CodeView";
import { readTextFile } from "@editor/components/viewer/nonpdf/readTextFile";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";
import { ViewerToolbar } from "@editor/components/viewer/nonpdf/ViewerToolbar";

type HtmlMode = "preview" | "source";

function HtmlSource({
  file,
  controls,
}: {
  file: File;
  controls: React.ReactNode;
}) {
  const content = useFileContent(file, readTextFile);
  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  return (
    <CodeView
      text={content.data}
      fileSize={file.size}
      language="markup"
      controls={controls}
    />
  );
}

export function HtmlViewer({ file }: { file: File }) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [mode, setMode] = useState<HtmlMode>("preview");
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  // Phones render a desktop-width document into ~400px, which reads as a blank
  // column, so the iframe is opt-in there. Derived rather than seeded into
  // state because useIsMobile resolves after first paint.
  const [optedIn, setOptedIn] = useState(false);
  const showPreview = !isMobile || optedIn;

  useEffect(() => {
    if (!showPreview || mode !== "preview") return;
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, showPreview, mode]);

  const controls = (
    <SegmentedControl<HtmlMode>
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
  if (mode === "source") return <HtmlSource file={file} controls={controls} />;

  return (
    <div className="nonpdf-view">
      <ViewerToolbar info={formatFileSize(file.size)}>
        {controls}
        {showPreview && (
          <InfoTooltip
            position="bottom"
            label={t(
              "viewer.nonPdf.htmlPreviewNote",
              "Images, styles and fonts this page loads from the web may not show.",
            )}
          />
        )}
        {isMobile && optedIn && (
          <BarButton
            icon="eye-off"
            label={t("viewer.nonPdf.htmlHidePreview", "Hide preview")}
            onClick={() => setOptedIn(false)}
          />
        )}
      </ViewerToolbar>
      {showPreview ? (
        objectUrl && (
          <iframe
            className="nonpdf-frame"
            src={objectUrl}
            title={t("viewer.nonPdf.htmlPreview", "HTML preview")}
            sandbox="allow-scripts"
          />
        )
      ) : (
        <ViewerMessage
          icon="file-html"
          title={t("viewer.nonPdf.htmlPreview", "HTML preview")}
          description={t(
            "viewer.nonPdf.htmlPreviewMobileHidden",
            "HTML pages are laid out for desktop widths, so the preview is off by default here.",
          )}
          actions={
            <Button variant="secondary" onClick={() => setOptedIn(true)}>
              {t("viewer.nonPdf.htmlShowPreview", "Show preview anyway")}
            </Button>
          }
        />
      )}
    </div>
  );
}
