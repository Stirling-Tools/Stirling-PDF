import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { CodeView } from "@editor/components/viewer/nonpdf/CodeView";
import { indentXml } from "@editor/components/viewer/nonpdf/formatXml";
import { readTextFile } from "@editor/components/viewer/nonpdf/readTextFile";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";

type XmlMode = "formatted" | "source";

export function XmlViewer({ file }: { file: File }) {
  const { t } = useTranslation();
  const content = useFileContent(file, readTextFile);
  const [mode, setMode] = useState<XmlMode>("formatted");
  const text = content.status === "ready" ? content.data : "";
  const formatted = useMemo(() => (text ? indentXml(text) : null), [text]);

  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  return (
    <CodeView
      text={mode === "formatted" ? (formatted ?? text) : text}
      fileSize={file.size}
      language="markup"
      controls={
        formatted !== null && (
          <SegmentedControl<XmlMode>
            size="xs"
            value={mode}
            onChange={setMode}
            ariaLabel={t("viewer.nonPdf.layout", "Layout")}
            options={[
              {
                value: "formatted",
                label: t("viewer.nonPdf.formatted", "Formatted"),
              },
              { value: "source", label: t("viewer.nonPdf.source", "Source") },
            ]}
          />
        )
      }
      notice={
        text !== "" &&
        formatted === null && (
          <div className="nonpdf-notice" role="status">
            {t("viewer.nonPdf.invalidXml", "Invalid XML - showing raw content")}
          </div>
        )
      }
    />
  );
}
