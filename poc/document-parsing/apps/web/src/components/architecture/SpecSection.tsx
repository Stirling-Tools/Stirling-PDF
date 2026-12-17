import { SPEC_STAGES, SPEC_TREE, type SpecNode, type SpecStage } from "../../lib/architecture";
import { Section } from "./Section";

function StageChip({ stage }: { stage: SpecStage }) {
  return <span className={`stage-chip stage-${stage}`}>{SPEC_STAGES[stage]}</span>;
}

function Node({ node, onGap }: { node: SpecNode; onGap: () => void }) {
  return (
    <li className={`spec-node stage-row-${node.stage}`}>
      <div className="spec-line">
        <code>{node.name}</code>
        <StageChip stage={node.stage} />
        {node.note && <span className="muted small">{node.note}</span>}
        {node.gap && (
          <button type="button" className="link-btn" onClick={onGap} title="Open the gap list in the Schemas view">
            gap: {node.gap}
          </button>
        )}
      </div>
      {node.children && (
        <ul className="spec-tree">
          {node.children.map((c) => (
            <Node key={c.name} node={c} onGap={onGap} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function SpecSection({ onGaps }: { onGaps: () => void }) {
  return (
    <Section title="The spec" lead="stirling.document v1 draft. The review's fixes are adopted and land before publishing; gaps link to the Schemas view, where each was found.">
      <div className="pill-row">
        {(Object.keys(SPEC_STAGES) as SpecStage[]).map((s) => (
          <StageChip key={s} stage={s} />
        ))}
      </div>
      <ul className="spec-tree root arch-card">
        {SPEC_TREE.map((n) => (
          <Node key={n.name} node={n} onGap={onGaps} />
        ))}
      </ul>
    </Section>
  );
}
