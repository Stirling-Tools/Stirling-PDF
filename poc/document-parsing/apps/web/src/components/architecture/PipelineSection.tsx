import { PIPE_NOTES } from "../../lib/architecture";
import { TIERS } from "../../lib/tiers";
import { TierBadge } from "../topbar/TierBadge";
import { PipelineDiagram } from "./PipelineDiagram";
import { Section } from "./Section";

export function PipelineSection() {
  return (
    <Section title="Pipeline" lead="Rules on every page; models only on the pages the page check flags; one merge, one reading order, our assembly.">
      <div className="pill-row">
        {TIERS.filter((t) => t.id !== "combined").map((t) => (
          <TierBadge key={t.id} tier={t} />
        ))}
        <span className="pipe-legend-ours">ours: merge and assembly</span>
      </div>
      <PipelineDiagram />
      <div className="arch-grid three">
        {PIPE_NOTES.map((n) => (
          <div key={n.title} className="arch-card">
            <h3>{n.title}</h3>
            <p className="small">{n.body}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}
