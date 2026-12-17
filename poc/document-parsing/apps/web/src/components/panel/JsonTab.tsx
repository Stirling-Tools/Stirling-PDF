import { downloadText } from "../../lib/format";
import { JsonNode } from "./JsonTree";
import type { TabProps } from "./tabTypes";

export function JsonTab({ doc, fileBase }: TabProps) {
  const text = () => JSON.stringify(doc, null, 2);
  return (
    <div className="tab-body">
      <div className="tab-actions">
        <span className="muted">stirling.document v{doc.version}</span>
        <button type="button" className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(text())}>
          Copy
        </button>
        <button type="button" className="btn btn-sm" onClick={() => downloadText(`${fileBase}.${doc.run?.mode ?? "result"}.json`, text(), "application/json")}>
          Download JSON
        </button>
      </div>
      <div className="json-tree">
        <JsonNode value={doc} depth={0} />
      </div>
    </div>
  );
}
