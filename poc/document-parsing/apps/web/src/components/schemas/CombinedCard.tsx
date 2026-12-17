import { COMBINED } from "../../lib/schemaMaps";
import { engineColor, inkOn } from "../../lib/palette";

function EngineChip({ id }: { id: string }) {
  return (
    <span className="engine-chips">
      {id.split(" + ").map((e) => {
        const bg = engineColor(e);
        return (
          <span key={e} className="engine-chip" style={{ background: bg, color: inkOn(bg) }}>
            {e}
          </span>
        );
      })}
    </span>
  );
}

export function CombinedCard() {
  return (
    <section className="card combined-card">
      <h3>Our combined spec: where auto gets each part</h3>
      <p className="muted small">From engine/app/modes/auto.py. Everything lands in one stirling.document; the Run tab shows the route per page.</p>
      <table className="map-table">
        <thead>
          <tr>
            <th>Part</th>
            <th>Our field</th>
            <th>From</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {COMBINED.map((c) => (
            <tr key={c.part}>
              <td>{c.part}</td>
              <td>
                <code>{c.ours}</code>
              </td>
              <td>
                <EngineChip id={c.from} />
              </td>
              <td className="map-note">{c.when}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
