import { formatMs } from "../../lib/format";
import { engineColor } from "../../lib/palette";
import { orderAgreement } from "../../lib/viewModel";
import type { PageInfo } from "../../types";
import { Swatch } from "../common/Badge";
import { Section } from "./FactsSections";
import type { JumpTarget } from "./tabTypes";

export function EngineChip({ engine }: { engine: string }) {
  return (
    <span className="engine-chip">
      <Swatch color={engineColor(engine)} />
      {engine}
    </span>
  );
}

// One cell per page coloured by the tier that handled it: the routing story at a glance.
export function TierStrip({ pages, onJump }: { pages: PageInfo[]; onJump: (t: JumpTarget) => void }) {
  return (
    <div className="tier-strip" role="list">
      {pages.map((p) => (
        <button key={p.page} type="button" role="listitem" className="tier-cell" style={{ background: engineColor(p.engine) }} title={`Page ${p.page}: ${p.engine}${p.route ? ` (${p.route})` : ""}`} onClick={() => onJump({ page: p.page })}>
          {p.page}
        </button>
      ))}
    </div>
  );
}

export function PageTable({ pages, onJump }: { pages: PageInfo[]; onJump: (t: JumpTarget) => void }) {
  const max = Math.max(1, ...pages.map((p) => p.ms ?? 0));
  return (
    <table className="page-table">
      <thead>
        <tr>
          <th>Page</th>
          <th>Engine</th>
          <th>Why</th>
          <th>Time</th>
        </tr>
      </thead>
      <tbody>
        {pages.map((p) => (
          <tr key={p.page} onClick={() => onJump({ page: p.page })}>
            <td>{p.page}</td>
            <td>
              <EngineChip engine={p.engine} />
              {p.textLayer && <div className="muted">text: {p.textLayer}</div>}
            </td>
            <td className="route">{p.route ?? <span className="muted">n/a</span>}</td>
            <td className="ms-cell">
              <span className="ms-bar" style={{ width: `${((p.ms ?? 0) / max) * 100}%`, background: engineColor(p.engine) }} />
              {formatMs(p.ms)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OrderCompare({ orders }: { orders: Record<string, string[]> }) {
  const keys = Object.keys(orders);
  if (keys.length < 2) return null;
  const [a, b] = keys;
  const agree = Math.round(orderAgreement(orders[a], orders[b]) * 100);
  return (
    <Section title="Reading order comparison">
      <p>
        <strong>{a}</strong> vs <strong>{b}</strong>: {agree}% of next-block steps agree. Pick an order in the viewer toolbar to draw its arrows.
      </p>
      <ul className="fact-list">
        {keys.map((k) => (
          <li key={k}>
            <EngineChip engine={k} /> <span className="muted">{orders[k].length} blocks</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
