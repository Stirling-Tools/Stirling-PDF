import { EDGE, POC_VS_PLAN, PRINCIPLES, PRODUCTS } from "../../lib/architecture";
import { Section } from "./Section";

export function WhatSection() {
  return (
    <Section title="What we build" lead="Buyers pay for two jobs our API does not do today.">
      <div className="arch-grid two">
        {PRODUCTS.map((p) => (
          <div key={p.name} className="arch-card product">
            <h3>{p.name}</h3>
            <p>{p.job}</p>
            <p className="muted small">{p.today}</p>
          </div>
        ))}
      </div>
      <div className="arch-card edge">
        <h3>{EDGE.title}</h3>
        <p>{EDGE.body}</p>
        <div className="pill-row">
          {EDGE.items.map((i) => (
            <span key={i} className="pill">
              {i}
            </span>
          ))}
        </div>
      </div>
      <p className="muted small">{POC_VS_PLAN}</p>
    </Section>
  );
}

export function PrinciplesSection() {
  return (
    <Section title="Principles" lead="Fixed. Everything else is configuration.">
      <ol className="arch-grid three principles">
        {PRINCIPLES.map((p, i) => (
          <li key={p.title} className="arch-card">
            <span className="principle-num">{i + 1}</span>
            <h3>{p.title}</h3>
            <p>{p.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}
