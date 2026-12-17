import type { Extracted } from "../../lib/features/extractor";
import { formatValue } from "../../lib/facts";

export type Row = Extracted | { name: string; value: null; confidence: 0; method: string; evidence: [] };

const cite = (r: Row) => r.evidence.map((e) => (e.cell ? `${e.block} cell ${e.cell.row},${e.cell.col}` : e.block || `page ${e.page}`)).slice(0, 2).join("; ") + (r.evidence.length > 2 ? ` +${r.evidence.length - 2}` : "");

function show(v: unknown): string {
  if (Array.isArray(v)) return `${v.length} item(s): ${v.map((x) => formatValue(Object.values(x as object)[0])).join(", ")}`;
  return v === null ? "not found" : formatValue(v);
}

function ValueRow({ r, active, low, onPick }: { r: Row; active: boolean; low: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`fx-value ${active ? "active" : ""} ${low ? "low" : ""} ${r.value === null ? "missing" : ""}`} onClick={onPick} disabled={!r.evidence.length}>
      <span className="fx-value-name">{r.name}</span>
      <span className="fx-value-val">{show(r.value)}</span>
      <span className="fx-conf" title="Heuristic confidence, not calibrated">
        <span style={{ width: `${Math.round(r.confidence * 100)}%` }} />
        <em>{r.value === null ? "-" : r.confidence.toFixed(2)}</em>
      </span>
      <span className="fx-value-cite">
        {r.method}
        {r.evidence.length ? ` . ${cite(r)}` : ""}
        {"note" in r && r.note ? ` . ${r.note}` : ""}
      </span>
    </button>
  );
}

export function ExtractResults({ rows, threshold, active, onPick }: { rows: Row[]; threshold: number; active: string | null; onPick: (name: string) => void }) {
  const review = rows.filter((r) => r.value !== null && r.confidence < threshold);
  const missing = rows.filter((r) => r.value === null);
  return (
    <div className="fx-results">
      <h3>Values</h3>
      {rows.map((r) => (
        <ValueRow key={r.name} r={r} active={active === r.name} low={r.value !== null && r.confidence < threshold} onPick={() => onPick(r.name)} />
      ))}
      <h3>
        Review queue <span className="muted">under {threshold.toFixed(2)}: {review.length + missing.length}</span>
      </h3>
      {review.length + missing.length === 0 && <p className="muted">Nothing to review at this threshold.</p>}
      {review.map((r) => (
        <button key={r.name} type="button" className="fx-review-item" onClick={() => onPick(r.name)}>
          <strong>{r.name}</strong> = {show(r.value)} <span className="muted">({r.confidence.toFixed(2)}, {r.method})</span>
        </button>
      ))}
      {missing.map((r) => (
        <div key={r.name} className="fx-review-item missing">
          <strong>{r.name}</strong> <span className="muted">not found: a reviewer fills it by hand</span>
        </div>
      ))}
    </div>
  );
}
