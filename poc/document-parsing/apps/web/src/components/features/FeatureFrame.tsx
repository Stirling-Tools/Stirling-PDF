import type { ReactNode } from "react";
import type { FeatureInfo } from "../../lib/features/registry";
import { Badge } from "../common/Badge";

export function FeatureFrame({ info, children, controls }: { info: FeatureInfo; children: ReactNode; controls?: ReactNode }) {
  return (
    <article className="fx-frame">
      <header className="fx-head">
        <div className="fx-title">
          <h2>{info.title}</h2>
          <Badge tone="combined">Project {info.project}</Badge>
          {info.tickets.map((t) => (
            <Badge key={t}>{t}</Badge>
          ))}
        </div>
        <p className="fx-lead">{info.lead}</p>
        <div className="fx-notes">
          <p className="fx-note fx-ships">
            <strong>What Stirling-PDF would ship:</strong> {info.ships}
          </p>
          <p className="fx-note fx-shortcut">
            <strong>POC shortcut:</strong> {info.shortcut}
          </p>
        </div>
      </header>
      {controls && <div className="fx-controls">{controls}</div>}
      {children}
    </article>
  );
}

export function SamplePicker({ value, options, onChange, label = "Sample" }: { value: string; options: Array<{ id: string; title: string }>; onChange: (id: string) => void; label?: string }) {
  return (
    <label className="fx-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.title}
          </option>
        ))}
      </select>
    </label>
  );
}

export function EngineNote({ available, reason }: { available: boolean; reason?: string }) {
  return available ? null : <span className="fx-engine-off">Engine feature unavailable: {reason ?? "engine not reachable"}</span>;
}
