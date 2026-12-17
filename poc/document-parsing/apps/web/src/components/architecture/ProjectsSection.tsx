import { PROJECTS, PROJECT_NOTES, RISKS, TICKETS } from "../../lib/architecture";
import { featuresForProject, type FeatureId } from "../../lib/features/registry";
import { Section } from "./Section";

function TicketChip({ id }: { id: string }) {
  const t = TICKETS[id];
  return (
    <span className="ticket-chip" title={t?.title}>
      {id}
    </span>
  );
}

function SeeIt({ project, onFeature }: { project: string; onFeature?: (id: FeatureId) => void }) {
  const list = featuresForProject(project);
  if (!list.length || !onFeature) return null;
  return (
    <div className="see-it">
      <span className="muted">See it:</span>
      {list.map((f) => (
        <button key={f.id} type="button" className="btn btn-sm" onClick={() => onFeature(f.id)}>
          {f.label}
        </button>
      ))}
    </div>
  );
}

export function ProjectsSection({ onFeature }: { onFeature?: (id: FeatureId) => void }) {
  return (
    <Section title="Projects and order">
      <div className="arch-grid four">
        {PROJECTS.map((p) => (
          <div key={p.id} className="arch-card project">
            <div className="arch-card-head">
              <span className="project-letter">{p.id}</span>
              <h3>{p.name}</h3>
            </div>
            <p className="small">{p.scope}</p>
            <div className="project-estimate">{p.estimate}</div>
            <div className="pill-row">
              {p.tickets.map((t) => (
                <TicketChip key={t} id={t} />
              ))}
            </div>
            <SeeIt project={p.id} onFeature={onFeature} />
          </div>
        ))}
      </div>
      <ul className="small">
        {PROJECT_NOTES.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <div className="arch-card">
        <h3>Scoping questions in Linear</h3>
        <ul className="ticket-list">
          {Object.values(TICKETS).map((t) => (
            <li key={t.id}>
              <TicketChip id={t.id} /> {t.title}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

export function RisksSection() {
  return (
    <Section title="Risks">
      <ul className="arch-grid three risk-list">
        {RISKS.map((r) => (
          <li key={r} className="arch-card risk">
            {r}
          </li>
        ))}
      </ul>
    </Section>
  );
}
