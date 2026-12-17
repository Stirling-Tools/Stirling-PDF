import { MODES } from "../../lib/modes";
import { GROUP_TIER, MODE_WEIGHTS, TIERS, modelSize, timingLabel, type Tier } from "../../lib/tiers";
import type { ModelInfo } from "../../types";
import { TierBadge } from "../topbar/TierBadge";

function presence(m: ModelInfo): string {
  if (m.present === true) return ", on disk";
  if (m.present === false) return ", missing";
  return m.present === null ? ", in docling sidecar" : "";
}

function LiveModels({ models }: { models: ModelInfo[] }) {
  if (!models.length) return null;
  return (
    <ul className="live-models">
      {models.map((m) => (
        <li key={m.id} className={m.present === false ? "missing" : ""}>
          <code>{m.id}</code> <span className="muted">{m.sizeMb ? `${m.sizeMb} MB` : "size not recorded"}, {m.licence ?? "licence ?"}
            {presence(m)}</span>
        </li>
      ))}
    </ul>
  );
}

function TierColumn({ tier, models }: { tier: Tier; models: ModelInfo[] }) {
  const modes = MODES.filter((m) => MODE_WEIGHTS[m.id].tier === tier.id);
  return (
    <div className={`weight-col tier-group-${tier.id}`}>
      <div className="tier-head">
        <TierBadge tier={tier} />
        <span className="tier-weight">{tier.weight}</span>
      </div>
      <p className="tier-explainer">{tier.explainer}</p>
      {modes.map((m) => {
        const w = MODE_WEIGHTS[m.id];
        return (
          <div key={m.id} className="weight-mode" title={w.timing ? `Measured: ${w.timing.where}` : undefined}>
            <strong>{m.label}</strong>
            <span>{w.runtime}</span>
            <span>
              {modelSize(w)} | {w.licence} | {timingLabel(w)}
            </span>
          </div>
        );
      })}
      <LiveModels models={models} />
    </div>
  );
}

// Modes and the engine's live model list (capabilities) side by side, one column per weight class.
export function WeightClasses({ models }: { models: ModelInfo[] }) {
  const tierModels = (id: string) => models.filter((m) => m.group && GROUP_TIER[m.group] === id && m.sizeMb !== 0);
  return (
    <section className="card">
      <h3>Engines by weight class</h3>
      <p className="muted small">
        ms/page from engine/RESULTS.md, fast from our gateway runs (hover for where). {models.length ? "Model files below are live from the engine." : "Engine not reachable, so the live model list is hidden."}
      </p>
      <div className="weight-grid">
        {TIERS.map((t) => (
          <TierColumn key={t.id} tier={t} models={t.id === "combined" ? [] : tierModels(t.id)} />
        ))}
      </div>
    </section>
  );
}
