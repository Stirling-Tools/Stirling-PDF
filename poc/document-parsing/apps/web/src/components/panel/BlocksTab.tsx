import { useEffect, useMemo, useRef, useState } from "react";
import { formatConfidence, preview } from "../../lib/format";
import { TYPE_COLORS, typeLabel } from "../../lib/palette";
import type { Block } from "../../types";
import { Swatch } from "../common/Badge";
import { Empty } from "../common/Feedback";
import type { TabProps } from "./tabTypes";

function BlockRow({ block, selected, onClick }: { block: Block; selected: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  return (
    <button ref={ref} type="button" className={`block-row ${selected ? "selected" : ""}`} onClick={onClick}>
      <span className="block-order">{block.order}</span>
      <span className="block-body">
        <span className="block-head">
          <Swatch color={TYPE_COLORS[block.type] ?? "#777"} />
          <strong>{typeLabel(block.type)}</strong>
          {block.level ? <span className="muted">L{block.level}</span> : null}
          <span className="muted">p{block.page}</span>
          <span className="muted">{formatConfidence(block.confidence)}</span>
          {!block.box && <span className="muted">no box</span>}
        </span>
        <span className="block-text">{preview(block.text, 180) || <em className="muted">(no text)</em>}</span>
      </span>
    </button>
  );
}

export function BlocksTab({ doc, selectedId, onJump }: TabProps) {
  const [q, setQ] = useState("");
  const blocks = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const sorted = [...doc.blocks].sort((a, b) => a.order - b.order);
    return needle ? sorted.filter((b) => b.text.toLowerCase().includes(needle) || b.type.includes(needle)) : sorted;
  }, [doc, q]);

  return (
    <div className="tab-body">
      <input className="search" placeholder="Filter blocks by text or type" value={q} onChange={(e) => setQ(e.target.value)} />
      {!blocks.length && <Empty>No blocks{q ? " match that filter" : ""}.</Empty>}
      <div className="block-list">
        {blocks.map((b) => (
          <BlockRow key={b.id} block={b} selected={b.id === selectedId} onClick={() => onJump({ page: b.page, box: b.box, blockId: b.id })} />
        ))}
      </div>
    </div>
  );
}
