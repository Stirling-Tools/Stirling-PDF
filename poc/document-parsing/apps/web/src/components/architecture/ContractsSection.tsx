import { CONTRACTS, CONTRACT_NOTE } from "../../lib/architecture";
import { TIERS } from "../../lib/tiers";
import { TierBadge } from "../topbar/TierBadge";
import { Section } from "./Section";

export function ContractsSection() {
  return (
    <Section title="Engine contracts" lead="The review split one ParseEngine into three.">
      <div className="arch-grid three">
        {CONTRACTS.map((c) => (
          <div key={c.name} className={`arch-card contract tier-group-${c.tier}`}>
            <div className="arch-card-head">
              <h3>{c.name}</h3>
              <TierBadge tier={TIERS.find((t) => t.id === c.tier)!} />
            </div>
            <p className="small">{c.who}</p>
            <pre className="signature">{c.signature}</pre>
            <p className="muted small">{c.traits}</p>
          </div>
        ))}
      </div>
      <p className="arch-callout">{CONTRACT_NOTE}</p>
    </Section>
  );
}
