import { STATUS_INFO, type MapStatus } from "../../lib/schemaMaps";

export function StatusChip({ status, count }: { status: MapStatus; count?: number }) {
  const info = STATUS_INFO[status];
  return (
    <span className={`status-chip status-${status}`} title={info.hint}>
      {count !== undefined && <strong>{count}</strong>} {info.label}
    </span>
  );
}
