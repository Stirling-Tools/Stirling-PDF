import { DECISION_1, RUNTIMES } from "../../lib/architecture";
import { Section } from "./Section";

function DecisionCard() {
  const d = DECISION_1;
  return (
    <div className="arch-card decision">
      <h3>{d.title}</h3>
      <div className="decision-grid">
        <div className="decision-col decided">
          <span className="decision-tag">Decided</span>
          <p>{d.decided}</p>
        </div>
        <div className="decision-col review">
          <span className="decision-tag">Review: Java + JPDFium</span>
          <p>{d.review}</p>
        </div>
        <div className="decision-col reco">
          <span className="decision-tag">Recommendation</span>
          <p>{d.recommendation}</p>
          <p className="decision-condition">
            <strong>Condition:</strong> {d.condition}
          </p>
        </div>
      </div>
      <p className="small">{d.either}</p>
    </div>
  );
}

export function RunsSection() {
  return (
    <Section title="Where it runs">
      <table className="map-table">
        <thead>
          <tr>
            <th>Runtime</th>
            <th>Today</th>
            <th>Role</th>
          </tr>
        </thead>
        <tbody>
          {RUNTIMES.map((r) => (
            <tr key={r.runtime}>
              <td>
                <strong>{r.runtime}</strong>
              </td>
              <td>{r.today}</td>
              <td>{r.role}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <DecisionCard />
    </Section>
  );
}
