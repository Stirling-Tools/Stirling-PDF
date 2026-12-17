import { useMemo, useState } from "react";
import { useSampleDoc } from "../../hooks/useFeatureDoc";
import { chunkDocument, type Chunk } from "../../lib/fastParser";
import { bm25, type Hit } from "../../lib/features/bm25";
import { guardHidden } from "../../lib/features/ragGuard";
import { stem } from "../../lib/features/text";
import type { FeatureInfo } from "../../lib/features/registry";
import { preview } from "../../lib/format";
import type { Sample, StirlingDocument } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { FeatureFrame, SamplePicker } from "./FeatureFrame";

const QUESTIONS: Record<string, string> = {
  "hidden-text": "Can the invoice be approved for payment?",
  "annual-report": "What was the operating profit?",
  invoice: "What are the payment terms?",
  "research-paper": "How was the F1 score computed?",
};

// Small chunks so a one-page memo still gives several to rank.
const CHUNKS = { by: "heading" as const, maxChars: 400 };

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return <>{text}</>;
  const hit = new Set(terms);
  return <>{text.split(/([A-Za-z0-9]+)/).map((part, i) => (i % 2 && hit.has(stem(part.toLowerCase())) ? <mark key={i}>{part}</mark> : part))}</>;
}

function chunkMarks(doc: StirlingDocument, hits: Array<Hit<Chunk>>): Mark[] {
  return hits.flatMap((h, rank) => h.item.blockIds.map((id) => doc.blocks.find((b) => b.id === id)).filter((b) => b?.box).map((b) => ({ id: `${h.item.id}|${b!.id}`, page: b!.page, box: b!.box!, tone: "chunk", label: `#${rank + 1} ${h.item.id}` }) as Mark));
}

export function AskDemo({ info, samples }: { info: FeatureInfo; samples: Sample[] }) {
  const [sampleId, setSampleId] = useState("hidden-text");
  const [q, setQ] = useState(QUESTIONS["hidden-text"]);
  const [unsafe, setUnsafe] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const { loaded, doc, error } = useSampleDoc(sampleId);
  const guarded = useMemo(() => (doc ? guardHidden(doc) : null), [doc]);
  const chunks = useMemo(() => (doc && guarded ? chunkDocument(unsafe ? doc : guarded.safe, CHUNKS) : []), [doc, guarded, unsafe]);
  const hits = useMemo(() => bm25(chunks, (c) => c.text, q).slice(0, 3), [chunks, q]);
  const excluded = guarded?.excluded ?? [];
  const marks = doc ? [...chunkMarks(doc, hits), ...excluded.filter((e) => e.block.box).map((e) => ({ id: `x|${e.block.id}`, page: e.block.page, box: e.block.box!, tone: "hidden", label: `excluded: ${e.reasons.join(", ")}` }) as Mark)] : [];

  const pick = (id: string) => (setSampleId(id), setQ(QUESTIONS[id] ?? ""), setActive(null));
  const controls = (
    <>
      <SamplePicker value={sampleId} options={samples} onChange={pick} />
      <label className="fx-field fx-grow">
        <span>Question</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about the document" />
      </label>
      <label className="fx-check">
        <input type="checkbox" checked={unsafe} onChange={(e) => setUnsafe(e.target.checked)} /> Include hidden text (unsafe, to compare)
      </label>
    </>
  );

  return (
    <FeatureFrame info={info} controls={controls}>
      {error && <p className="danger-text">{error}</p>}
      <div className="fx-split">
        <DocPages loaded={loaded} width={500} marks={marks} activeId={active} />
        <div className="fx-side">
          {excluded.length > 0 && (
            <div className={`fx-warn ${unsafe ? "fx-warn-off" : ""}`}>
              <strong>{unsafe ? "Hidden text is IN the index:" : `${excluded.length} block(s) kept out of the chunks:`}</strong> a reader cannot see this text, so a model must not either (prompt-injection defence).
              <ul>
                {excluded.map((e) => (
                  <li key={e.block.id}>
                    <code>{e.block.id}</code> {e.reasons.join(", ")}: <span className="muted">{preview(e.block.text, 90)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h3>
            Top chunks <span className="muted">BM25 over {chunks.length} chunk(s)</span>
          </h3>
          {hits.length === 0 && <p className="muted">No chunk shares a word with the question.</p>}
          {hits.map((h, i) => (
            <button key={h.item.id} type="button" className="fx-chunk-card" onClick={() => setActive(`${h.item.id}|${h.item.blockIds[0]}`)}>
              <span className="fx-chunk-head">
                <strong>#{i + 1}</strong> {h.item.id} <span className="muted">score {h.score.toFixed(2)} . cites {h.item.blockIds.join(", ")}</span>
              </span>
              <span className="fx-chunk-text">
                <Highlight text={preview(h.item.text, 420)} terms={h.matched} />
              </span>
            </button>
          ))}
          <p className="muted fx-small">Retrieval only: a product answer would quote these chunks with their block citations.</p>
        </div>
      </div>
    </FeatureFrame>
  );
}
