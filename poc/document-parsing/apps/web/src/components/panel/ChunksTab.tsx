import { useMemo } from "react";
import { chunkDocument } from "../../lib/fastParser";
import { downloadText } from "../../lib/format";
import { Empty } from "../common/Feedback";
import { jumpToBlock, type TabProps } from "./tabTypes";

export function ChunksTab({ doc, fileBase, onJump }: TabProps) {
  const chunks = useMemo(() => chunkDocument(doc), [doc]);
  if (!chunks.length) return <Empty>No chunks: this result has no text blocks.</Empty>;
  return (
    <div className="tab-body">
      <div className="tab-actions">
        <span className="muted">{chunks.length} chunks for RAG, split on headings</span>
        <button type="button" className="btn btn-sm" onClick={() => downloadText(`${fileBase}-chunks.json`, JSON.stringify(chunks, null, 2), "application/json")}>
          Download
        </button>
      </div>
      {chunks.map((c) => (
        <section key={c.id} className="card chunk">
          <div className="card-head">
            <strong>{c.id}</strong>
            {c.path.length > 0 && <span className="breadcrumb">{c.path.join(" / ")}</span>}
            <span className="muted">
              p{c.pages.join(", ")} . {c.text.length} chars
            </span>
            {c.blockIds[0] && (
              <button type="button" className="btn btn-sm" onClick={() => jumpToBlock(doc, c.blockIds[0], onJump)}>
                Show
              </button>
            )}
          </div>
          <pre className="chunk-text">{c.text}</pre>
        </section>
      ))}
    </div>
  );
}
