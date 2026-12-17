import type { ReactNode } from "react";
import { SECTIONS, type SectionId } from "../../lib/architecture";
import type { FeatureId } from "../../lib/features/registry";
import { ContractsSection } from "./ContractsSection";
import { MeasuredSection } from "./MeasuredSection";
import { PipelineSection } from "./PipelineSection";
import { ProfilesSection } from "./ProfilesSection";
import { ProjectsSection, RisksSection } from "./ProjectsSection";
import { ReviewSection } from "./ReviewSection";
import { RunsSection } from "./RunsSection";
import { SpecSection } from "./SpecSection";
import { PrinciplesSection, WhatSection } from "./WhatSection";

interface Props {
  section: string | null;
  onSection: (id: SectionId) => void;
  onGaps: () => void;
  onFeature?: (id: FeatureId) => void;
}

export function ArchitectureView({ section, onSection, onGaps, onFeature }: Props) {
  const current = (SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]).id;
  const body: Record<SectionId, ReactNode> = {
    what: <WhatSection />,
    principles: <PrinciplesSection />,
    spec: <SpecSection onGaps={onGaps} />,
    contracts: <ContractsSection />,
    pipeline: <PipelineSection />,
    runs: <RunsSection />,
    profiles: <ProfilesSection />,
    measured: <MeasuredSection />,
    projects: <ProjectsSection onFeature={onFeature} />,
    risks: <RisksSection />,
    review: <ReviewSection />,
  };
  const idx = SECTIONS.findIndex((s) => s.id === current);
  return (
    <main className="schemas arch">
      <nav className="schema-nav" aria-label="Architecture sections">
        {SECTIONS.map((s, i) => (
          <button key={s.id} type="button" className={`schema-nav-item ${s.id === current ? "active" : ""}`} onClick={() => onSection(s.id)} aria-current={s.id === current}>
            <span className="schema-nav-name">
              <span className="muted">{i + 1}.</span> {s.label}
            </span>
          </button>
        ))}
      </nav>
      <div className="schemas-body" key={current}>
        {body[current]}
        <div className="arch-pager">
          {idx > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => onSection(SECTIONS[idx - 1].id)}>
              &larr; {SECTIONS[idx - 1].label}
            </button>
          )}
          {idx < SECTIONS.length - 1 && (
            <button type="button" className="btn btn-primary" onClick={() => onSection(SECTIONS[idx + 1].id)}>
              {SECTIONS[idx + 1].label} &rarr;
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
