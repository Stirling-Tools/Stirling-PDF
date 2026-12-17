import { REVIEW } from "../../lib/architecture";
import { Section } from "./Section";

export function ReviewSection() {
  return (
    <Section title="Independent review" lead={REVIEW.by}>
      <blockquote className="verdict">{REVIEW.verdict}</blockquote>
      <h3>The five changes</h3>
      <ol className="change-list">
        {REVIEW.changes.map((c) => (
          <li key={c.title} className="arch-card change">
            <div className="arch-card-head">
              <strong>{c.title}</strong>
              <span className={`status-pill ${c.status}`}>{c.status === "adopted" ? "adopted" : "open decision"}</span>
            </div>
            <p className="small">{c.why}</p>
          </li>
        ))}
      </ol>
      <h3>Deck claims the measurements do not support</h3>
      <ul className="claim-list">
        {REVIEW.unsupported.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
    </Section>
  );
}
