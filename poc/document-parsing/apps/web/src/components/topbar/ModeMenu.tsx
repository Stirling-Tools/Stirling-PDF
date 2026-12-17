import { useCallback, useState, type ReactNode } from "react";
import { useClickOutside } from "../../hooks/useSmallHooks";
import type { Availability } from "../../lib/availability";
import { MODES, kindLabel, modeInfo, type ModeInfo } from "../../lib/modes";
import { MODE_WEIGHTS, TIERS, modelSize, tierOf, timingLabel, type Tier } from "../../lib/tiers";
import type { ModeId } from "../../types";
import { Badge } from "../common/Badge";
import { TierBadge } from "./TierBadge";

interface Props {
  value: ModeId;
  onChange: (m: ModeId) => void;
  availability: (m: ModeId) => Availability;
  label: string;
}

function KindBadge({ info }: { info: ModeInfo }) {
  return <Badge tone={info.kind}>{kindLabel(info.kind)}</Badge>;
}

function WeightLine({ id }: { id: ModeId }) {
  const w = MODE_WEIGHTS[id];
  return (
    <div className="mode-weight" title={w.timing ? `Measured: ${w.timing.where}` : "No timing recorded yet"}>
      <span>{w.runtime}</span>
      <span>{modelSize(w)}</span>
      <span>{w.licence}</span>
      <span className={w.timing ? "" : "muted"}>{timingLabel(w)}</span>
    </div>
  );
}

function ModeOption({ info, avail, active, onPick }: { info: ModeInfo; avail: Availability; active: boolean; onPick: () => void }) {
  return (
    <button type="button" role="option" aria-selected={active} className={`mode-option ${active ? "active" : ""}`} disabled={!avail.available} onClick={onPick} title={avail.reason}>
      <div className="mode-option-head">
        <span className="mode-name">{info.label}</span>
        <KindBadge info={info} />
        {info.browser && <Badge tone="local">browser ok</Badge>}
      </div>
      <div className="mode-summary">{info.summary}</div>
      <WeightLine id={info.id} />
      {!avail.available && <div className="mode-reason">{avail.reason}</div>}
    </button>
  );
}

function TierGroup({ tier, children }: { tier: Tier; children: ReactNode }) {
  return (
    <div className={`tier-group tier-group-${tier.id}`}>
      <div className="tier-head">
        <TierBadge tier={tier} />
        <span className="tier-weight">{tier.weight}</span>
      </div>
      <div className="tier-explainer">{tier.explainer}</div>
      {children}
    </div>
  );
}

export function ModeMenu({ value, onChange, availability, label }: Props) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickOutside<HTMLDivElement>(open, close);
  const current = modeInfo(value);

  return (
    <div className="mode-menu" ref={ref}>
      <span className="control-label">{label}</span>
      <button type="button" className="mode-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <TierBadge tier={tierOf(value)} />
        <span className="mode-name">{current.label}</span>
        <KindBadge info={current} />
        <span className="chevron" aria-hidden>
          &#9662;
        </span>
      </button>
      {open && (
        <div className="mode-popover" role="listbox">
          {TIERS.map((t) => (
            <TierGroup key={t.id} tier={t}>
              {MODES.filter((m) => MODE_WEIGHTS[m.id].tier === t.id).map((m) => (
                <ModeOption key={m.id} info={m} avail={availability(m.id)} active={m.id === value} onPick={() => (onChange(m.id), close())} />
              ))}
            </TierGroup>
          ))}
        </div>
      )}
    </div>
  );
}
