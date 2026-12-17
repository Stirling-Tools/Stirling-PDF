import { MEASURED, MEASURED_CAVEAT } from "../../lib/architecture";
import { Section } from "./Section";

export function MeasuredSection() {
  return (
    <Section title="Measured">
      <p className="arch-callout warn">{MEASURED_CAVEAT}</p>
      <table className="map-table">
        <thead>
          <tr>
            <th>Engine</th>
            <th>Speed</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {MEASURED.map((m) => (
            <tr key={m.engine}>
              <td>
                <strong>{m.engine}</strong>
              </td>
              <td className="num">{m.speed}</td>
              <td>
                {m.notes}
                {m.caveat && <div className="caveat">{m.caveat}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
