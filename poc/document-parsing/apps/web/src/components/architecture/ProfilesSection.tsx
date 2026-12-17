import { PROFILES, PROFILE_NOTE } from "../../lib/architecture";
import { TIERS } from "../../lib/tiers";
import { TierBadge } from "../topbar/TierBadge";
import { Section } from "./Section";

export function ProfilesSection() {
  return (
    <Section title="Hardware profiles" lead="Pi to GPU: one contract, different defaults.">
      <div className="arch-grid five">
        {PROFILES.map((p) => (
          <div key={p.name} className="arch-card profile">
            <h3>{p.name}</h3>
            <div className="pill-row">
              {TIERS.filter((t) => p.tiers.includes(t.id)).map((t) => (
                <TierBadge key={t.id} tier={t} />
              ))}
            </div>
            <p className="small">{p.runs}</p>
          </div>
        ))}
      </div>
      <p className="arch-callout warn">{PROFILE_NOTE}</p>
    </Section>
  );
}
