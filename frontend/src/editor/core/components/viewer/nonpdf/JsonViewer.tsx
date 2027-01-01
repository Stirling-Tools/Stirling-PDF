import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@editor/ui/SegmentedControl";
import { CodeView } from "@editor/components/viewer/nonpdf/CodeView";
import { indentJson } from "@editor/components/viewer/nonpdf/formatJson";
import { JsonTree } from "@editor/components/viewer/nonpdf/JsonTree";
import {
  JsonLineError,
  parseJson,
} from "@editor/components/viewer/nonpdf/jsonRows";
import { readTextFile } from "@editor/components/viewer/nonpdf/readTextFile";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";

type JsonMode = "tree" | "formatted" | "source";

export function JsonViewer({ file }: { file: File }) {
  const { t } = useTranslation();
  const content = useFileContent(file, readTextFile);
  const [mode, setMode] = useState<JsonMode>("tree");
  const text = content.status === "ready" ? content.data : "";
  const isLines = /\.jsonl$/i.test(file.name);

  const parsed = useMemo(() => {
    try {
      return { value: parseJson(text, isLines) };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
        line: error instanceof JsonLineError ? error.line : null,
      };
    }
  }, [text, isLines]);
  const formatted = useMemo(() => {
    if (mode !== "formatted" || "error" in parsed) return text;
    return isLines
      ? text
          .split(/\r?\n/)
          .filter((line) => line.trim() !== "")
          .map(indentJson)
          .join("\n")
      : indentJson(text);
  }, [mode, parsed, text, isLines]);

  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  if ("error" in parsed) {
    return (
      <CodeView
        text={text}
        fileSize={file.size}
        language="json"
        notice={
          text !== "" && (
            <div className="nonpdf-notice" role="status">
              {parsed.line === null
                ? t(
                    "viewer.nonPdf.invalidJson",
                    "Invalid JSON - showing raw content",
                  )
                : t(
                    "viewer.nonPdf.invalidJsonLine",
                    "Invalid JSON on line {{line}} - showing raw content",
                    { line: parsed.line },
                  )}{" "}
              ({parsed.error})
            </div>
          )
        }
      />
    );
  }

  const controls = (
    <SegmentedControl<JsonMode>
      size="xs"
      value={mode}
      onChange={setMode}
      ariaLabel={t("viewer.nonPdf.layout", "Layout")}
      options={[
        { value: "tree", label: t("viewer.nonPdf.tree", "Tree") },
        {
          value: "formatted",
          label: t("viewer.nonPdf.formatted", "Formatted"),
        },
        { value: "source", label: t("viewer.nonPdf.source", "Source") },
      ]}
    />
  );
  return mode === "tree" ? (
    <JsonTree value={parsed.value} fileSize={file.size} controls={controls} />
  ) : (
    <CodeView
      text={formatted}
      fileSize={file.size}
      language="json"
      controls={controls}
    />
  );
}
