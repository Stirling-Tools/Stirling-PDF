import { useMemo, useState } from "react";
import { useSampleDoc } from "../../hooks/useFeatureDoc";
import { diffDocs, type Change, type ChangeKind } from "../../lib/features/diff";
import type { FeatureInfo } from "../../lib/features/registry";
import { preview } from "../../lib/format";
import type { Sample } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { FeatureFrame, SamplePicker } from "./FeatureFrame";

const KINDS: ChangeKind[] = ["removed", "added", "changed", "moved"];

function marksFor(changes: Change[], side: "a" | "b"): Mark[] {
  return changes.flatMap((c, i) => {
    const r = c[side];
    return r?.box ? [{ id: `c${i}`, page: r.page, box: r.box, tone: c.kind, label: `${c.kind}: ${r.text}` } as Mark] : [];
  });
}

function ChangeItem({ c, active, onPick }: { c: Change; active: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`fx-change fx-change-${c.kind} ${active ? "active" : ""}`} onClick={onPick}>
      <span className={`fx-kind fx-kind-${c.kind}`}>{c.kind}</span>
      {c.kind === "changed" ? (
        <span>
          <del>{preview(c.a!.text, 90)}</del>
          <ins>{preview(c.b!.text, 90)}</ins>
        </span>
      ) : (
        <span>{preview((c.a ?? c.b)!.text, 120)}</span>
      )}
      <span className="muted fx-small">
        {c.a ? `v1 ${c.a.block}` : ""} {c.b ? `v2 ${c.b.block}` : ""} {c.detail ?? ""}
      </span>
    </button>
  );
}

export function DiffDemo({ info, samples }: { info: FeatureInfo; samples: Sample[] }) {
  const [aId, setA] = useState("invoice");
  const [bId, setB] = useState("invoice-v2");
  const [active, setActive] = useState<string | null>(null);
  const a = useSampleDoc(aId);
  const b = useSampleDoc(bId);
  const changes = useMemo(() => (a.doc && b.doc ? diffDocs(a.doc, b.doc) : []), [a.doc, b.doc]);
  const counts = KINDS.map((k) => `${changes.filter((c) => c.kind === k).length} ${k}`).join(", ");

  const controls = (
    <>
      <SamplePicker label="Version 1" value={aId} options={samples} onChange={(id) => (setA(id), setActive(null))} />
      <SamplePicker label="Version 2" value={bId} options={samples} onChange={(id) => (setB(id), setActive(null))} />
      <span className="fx-legend">
        {KINDS.map((k) => (
          <span key={k} className={`fx-kind fx-kind-${k}`}>
            {k}
          </span>
        ))}
      </span>
    </>
  );

  return (
    <FeatureFrame info={info} controls={controls}>
      {(a.error || b.error) && <p className="danger-text">{a.error ?? b.error}</p>}
      <div className="fx-split">
        <DocPages loaded={a.loaded} width={400} marks={marksFor(changes, "a")} activeId={active} onMark={setActive} caption={`Version 1: ${aId}`} />
        <DocPages loaded={b.loaded} width={400} marks={marksFor(changes, "b")} activeId={active} onMark={setActive} caption={`Version 2: ${bId}`} />
        <div className="fx-side fx-narrow">
          <h3>
            Changes <span className="muted">{counts}</span>
          </h3>
          {a.doc && b.doc && changes.length === 0 && <p className="muted">No differences at block level.</p>}
          {changes.map((c, i) => (
            <ChangeItem key={i} c={c} active={active === `c${i}`} onPick={() => setActive(`c${i}`)} />
          ))}
        </div>
      </div>
    </FeatureFrame>
  );
}
