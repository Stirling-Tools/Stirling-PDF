import { GAPS, enginesWithGap } from "../../lib/schemaMaps";

export function GapList({ onEngine }: { onEngine: (id: string) => void }) {
  return (
    <section className="card gap-card">
      <h3>Gaps we found, and what v1.1 would add</h3>
      <p className="muted small">Found while mapping real outputs in the bake-off. Every proposal is optional, so v1 documents stay valid.</p>
      <ol className="gap-list">
        {GAPS.map((g) => (
          <li key={g.id} className="gap-item">
            <div className="gap-head">
              <strong>{g.title}</strong>
              <span className="gap-engines">
                lost from{" "}
                {enginesWithGap(g.id).map((e) => (
                  <button key={e.id} type="button" className="link-btn" onClick={() => onEngine(e.id)}>
                    {e.name}
                  </button>
                ))}
              </span>
            </div>
            <p>{g.found}</p>
            <code className="gap-proposal">+ {g.proposal}</code>
          </li>
        ))}
      </ol>
    </section>
  );
}
