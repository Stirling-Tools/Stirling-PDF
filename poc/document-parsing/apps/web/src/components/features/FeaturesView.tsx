import type { ReactNode } from "react";
import { featureCap } from "../../lib/features/featureCaps";
import { FEATURES, featureById, type FeatureId } from "../../lib/features/registry";
import type { Capabilities, Sample } from "../../types";
import { AskDemo } from "./AskDemo";
import { DiffDemo } from "./DiffDemo";
import { ExtractDemo } from "./ExtractDemo";
import { RedactDemo } from "./RedactDemo";
import { SearchableDemo } from "./SearchableDemo";
import { TagDemo } from "./TagDemo";
import { TrustDemo } from "./TrustDemo";

interface Props {
  feature: string | null;
  onFeature: (id: FeatureId) => void;
  samples: Sample[];
  caps: Capabilities | null;
  capsError: string | null;
}

export function FeaturesView({ feature, onFeature, samples, caps, capsError }: Props) {
  const info = featureById(feature);
  const cap = (id: string) => featureCap(caps, id, capsError);
  const body: Record<FeatureId, ReactNode> = {
    extract: <ExtractDemo info={info} samples={samples} llm={cap("llm")} />,
    ask: <AskDemo info={info} samples={samples} />,
    tag: <TagDemo info={info} samples={samples} />,
    searchable: <SearchableDemo info={info} samples={samples} cap={cap("searchable")} />,
    redact: <RedactDemo info={info} samples={samples} redact={cap("redact")} fill={cap("fill")} />,
    diff: <DiffDemo info={info} samples={samples} />,
    trust: <TrustDemo info={info} samples={samples} cap={cap("trust")} />,
  };
  const idx = FEATURES.indexOf(info);
  return (
    <main className="schemas fx">
      <nav className="schema-nav" aria-label="Feature demos">
        {FEATURES.map((f, i) => (
          <button key={f.id} type="button" className={`schema-nav-item ${f.id === info.id ? "active" : ""}`} onClick={() => onFeature(f.id)} aria-current={f.id === info.id}>
            <span className="schema-nav-name">
              <span className="muted">{i + 1}.</span> {f.label}
            </span>
            <span className="schema-nav-meta muted">Project {f.project}{f.tickets.length ? ` . ${f.tickets.join(", ")}` : ""}</span>
          </button>
        ))}
      </nav>
      <div className="schemas-body" key={info.id}>
        {body[info.id]}
        <div className="arch-pager">
          {idx > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => onFeature(FEATURES[idx - 1].id)}>
              &larr; {FEATURES[idx - 1].label}
            </button>
          )}
          {idx < FEATURES.length - 1 && (
            <button type="button" className="btn btn-primary" onClick={() => onFeature(FEATURES[idx + 1].id)}>
              {FEATURES[idx + 1].label} &rarr;
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
