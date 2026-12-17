import { useMemo, useState } from "react";
import { toMarkdown } from "../../lib/fastParser";
import { downloadText } from "../../lib/format";
import { Empty } from "../common/Feedback";
import { Segmented } from "../common/Segmented";
import { MarkdownView } from "./MarkdownView";
import type { TabProps } from "./tabTypes";

type View = "rendered" | "raw";

export function MarkdownTab({ doc, fileBase }: TabProps) {
  const [view, setView] = useState<View>("rendered");
  const md = useMemo(() => toMarkdown(doc), [doc]);
  if (!md.trim()) return <Empty>No text blocks to turn into Markdown.</Empty>;
  return (
    <div className="tab-body">
      <div className="tab-actions">
        <Segmented<View> size="sm" value={view} onChange={setView} options={[{ id: "rendered", label: "Rendered" }, { id: "raw", label: "Raw" }]} />
        <button type="button" className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(md)}>
          Copy
        </button>
        <button type="button" className="btn btn-sm" onClick={() => downloadText(`${fileBase}.md`, md, "text/markdown")}>
          Download .md
        </button>
      </div>
      {view === "rendered" ? <MarkdownView markdown={md} /> : <pre className="raw">{md}</pre>}
    </div>
  );
}
