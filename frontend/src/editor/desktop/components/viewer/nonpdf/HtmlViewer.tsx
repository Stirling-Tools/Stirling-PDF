import { invoke } from "@tauri-apps/api/core";
import { HtmlViewer as CoreHtmlViewer } from "@editor-core/components/viewer/nonpdf/HtmlViewer";

async function resolvePreviewSrc(file: File): Promise<string> {
  const id = crypto.randomUUID();
  const bytes = new Uint8Array(await file.arrayBuffer());
  await invoke("cache_html_preview", { id, bytes });
  return `htmlpreview://localhost/${id}`;
}

export function HtmlViewer({ file }: { file: File }) {
  return <CoreHtmlViewer file={file} resolveSrc={resolvePreviewSrc} />;
}
