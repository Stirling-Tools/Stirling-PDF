import type { FieldMap, MapStatus } from "../../lib/schemaMaps";
import { StatusChip } from "./StatusChip";

function FieldName({ name, empty }: { name: string | null; empty: string }) {
  return name ? <code>{name}</code> : <span className="muted">{empty}</span>;
}

export function MappingTable({ rows, filter }: { rows: FieldMap[]; filter: MapStatus | null }) {
  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  return (
    <table className="map-table">
      <thead>
        <tr>
          <th>Native field</th>
          <th />
          <th>Our field</th>
          <th>Status</th>
          <th>What happens</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((r, i) => (
          <tr key={i} className={`map-row row-${r.status}`}>
            <td>
              <FieldName name={r.native} empty="(none)" />
            </td>
            <td className="map-arrow" aria-hidden>
              &rarr;
            </td>
            <td>
              <FieldName name={r.ours} empty="(not kept)" />
            </td>
            <td>
              <StatusChip status={r.status} />
            </td>
            <td className="map-note">
              {r.note}
              {r.gap && <span className="gap-ref">gap: {r.gap}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
