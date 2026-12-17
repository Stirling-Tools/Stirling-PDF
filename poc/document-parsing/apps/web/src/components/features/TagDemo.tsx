import { useEffect, useMemo, useState } from "react";
import { useSampleDoc } from "../../hooks/useFeatureDoc";
import type { FeatureInfo } from "../../lib/features/registry";
import { readStructTree } from "../../lib/features/structTree";
import { buildTagTree, countRoles, type TagNode } from "../../lib/features/tagTree";
import type { Sample } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { FeatureFrame, SamplePicker } from "./FeatureFrame";
import { findNode, TagTreeView } from "./TagTreeView";

const SKIP = ["Document", "StructTreeRoot", "MCID"];

// Role counts that differ between two trees; empty means they agree.
function roleDiff(a: TagNode, b: TagNode): string[] {
  const ca = countRoles(a), cb = countRoles(b);
  return [...new Set([...ca.keys(), ...cb.keys()])].filter((r) => !SKIP.includes(r) && ca.get(r) !== cb.get(r)).map((r) => `${r}: ours ${ca.get(r) ?? 0}, author ${cb.get(r) ?? 0}`);
}

const roleSummary = (n: TagNode) => [...countRoles(n)].filter(([r]) => !SKIP.includes(r)).map(([r, k]) => `${r} ${k}`).join(", ");

function TreeColumn({ title, sub, root, hover, onHover }: { title: string; sub: string; root: TagNode; hover: string | null; onHover: (k: string | null) => void }) {
  return (
    <section className="fx-tree">
      <h3>{title}</h3>
      <p className="muted fx-small">{sub}</p>
      <ul className="fx-tree-root">
        <TagTreeView node={root} hover={hover} onHover={onHover} />
      </ul>
    </section>
  );
}

export function TagDemo({ info, samples }: { info: FeatureInfo; samples: Sample[] }) {
  const [sampleId, setSampleId] = useState("tagged");
  const [hover, setHover] = useState<string | null>(null);
  const [theirs, setTheirs] = useState<TagNode | null | "loading">("loading");
  const { loaded, doc, error } = useSampleDoc(sampleId);
  const ours = useMemo(() => (doc ? buildTagTree(doc) : null), [doc]);

  useEffect(() => {
    setTheirs("loading");
    if (!loaded) return;
    let alive = true;
    readStructTree(loaded.pdf).then((t) => alive && setTheirs(t), () => alive && setTheirs(null));
    return () => {
      alive = false;
    };
  }, [loaded]);

  const node = (ours && findNode(ours.root, hover)) || (theirs && theirs !== "loading" && findNode(theirs, hover)) || null;
  const marks: Mark[] = node?.box ? [{ id: node.key, page: node.page ?? 1, box: node.box, tone: "tag", label: node.role }] : [];

  return (
    <FeatureFrame info={info} controls={<SamplePicker value={sampleId} options={samples} onChange={(id) => (setSampleId(id), setHover(null))} />}>
      {error && <p className="danger-text">{error}</p>}
      {ours && theirs && theirs !== "loading" && (
        <p className={roleDiff(ours.root, theirs).length ? "fx-warn" : "fx-proof-list"}>
          {roleDiff(ours.root, theirs).length ? `Differs from the author's tree: ${roleDiff(ours.root, theirs).join("; ")}` : "Role counts match the author's structure tree. Ours comes from the parse alone: the parser only checks that a tree exists, it never reads its tags."}
        </p>
      )}
      <div className="fx-split">
        <DocPages loaded={loaded} width={460} marks={marks} activeId={node?.key} caption="Hover a tag to see its box" />
        <div className="fx-trees">
          {ours && (
            <TreeColumn title="Ours: from the spec" sub={`${roleSummary(ours.root)}${ours.artifacts.length ? `; ${ours.artifacts.length} header/footer block(s) as Artifact` : ""}`} root={ours.root} hover={hover} onHover={setHover} />
          )}
          {theirs === "loading" ? (
            <p className="muted">Reading the existing structure tree...</p>
          ) : theirs ? (
            <TreeColumn title="Existing: the author's tags" sub={`pdf.js getStructTree: ${roleSummary(theirs)}`} root={theirs} hover={hover} onHover={setHover} />
          ) : (
            <section className="fx-tree fx-tree-empty">
              <h3>Existing tags</h3>
              <p className="muted">This PDF has no structure tree, so a screen reader gets one flat run of text. Ours is what auto-tagging would add.</p>
            </section>
          )}
        </div>
      </div>
    </FeatureFrame>
  );
}
