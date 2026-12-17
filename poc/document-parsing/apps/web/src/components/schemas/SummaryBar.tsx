import { STATUS_ORDER, statusCounts, type FieldMap, type MapStatus } from "../../lib/schemaMaps";
import { StatusChip } from "./StatusChip";

interface Props {
  rows: FieldMap[];
  filter: MapStatus | null;
  onFilter: (s: MapStatus | null) => void;
}

// Proportional bar plus one chip per status; chips double as a filter for the table below.
export function SummaryBar({ rows, filter, onFilter }: Props) {
  const counts = statusCounts(rows);
  const present = STATUS_ORDER.filter((s) => counts[s] > 0);
  return (
    <div className="summary-bar">
      <div className="summary-track" aria-hidden>
        {present.map((s) => (
          <span key={s} className={`summary-seg status-${s}`} style={{ flexGrow: counts[s] }} />
        ))}
      </div>
      <div className="summary-chips">
        {present.map((s) => (
          <button key={s} type="button" className={`chip-btn ${filter === s ? "on" : ""}`} aria-pressed={filter === s} onClick={() => onFilter(filter === s ? null : s)}>
            <StatusChip status={s} count={counts[s]} />
          </button>
        ))}
        {filter && (
          <button type="button" className="link-btn" onClick={() => onFilter(null)}>
            Show all {rows.length}
          </button>
        )}
      </div>
    </div>
  );
}
