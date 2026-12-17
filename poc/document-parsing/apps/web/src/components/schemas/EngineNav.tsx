import { ENGINE_SCHEMAS, statusCounts, type EngineSchema } from "../../lib/schemaMaps";
import { TierBadge } from "../topbar/TierBadge";
import { tierOfSchema } from "./tierOfSchema";

interface Props {
  current: string | null;
  onPick: (id: string | null) => void;
}

function NavItem({ e, active, onPick }: { e: EngineSchema; active: boolean; onPick: () => void }) {
  const c = statusCounts(e.rows);
  return (
    <button type="button" className={`schema-nav-item ${active ? "active" : ""}`} onClick={onPick} aria-current={active}>
      <span className="schema-nav-name">{e.name}</span>
      <span className="schema-nav-meta">
        <TierBadge tier={tierOfSchema(e)} />
        <span className="muted">
          {c.dropped} dropped, {c.converted} converted
        </span>
      </span>
    </button>
  );
}

export function EngineNav({ current, onPick }: Props) {
  return (
    <nav className="schema-nav" aria-label="Engines">
      <button type="button" className={`schema-nav-item overview ${current ? "" : "active"}`} onClick={() => onPick(null)}>
        <span className="schema-nav-name">Our combined spec</span>
        <span className="muted">What auto takes from where, and the gaps</span>
      </button>
      {ENGINE_SCHEMAS.map((e) => (
        <NavItem key={e.id} e={e} active={e.id === current} onPick={() => onPick(e.id)} />
      ))}
    </nav>
  );
}
