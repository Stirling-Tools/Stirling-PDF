import type { ReactNode } from "react";
import { formatBytes, formatValue, type NormalFacts } from "../../lib/facts";
import { preview } from "../../lib/format";
import { Badge } from "../common/Badge";
import type { JumpTarget } from "./tabTypes";

type Jump = (t: JumpTarget) => void;

export function Section({ title, count, children, tone }: { title: string; count?: number; children: ReactNode; tone?: "danger" }) {
  return (
    <section className={`card ${tone === "danger" ? "card-danger" : ""}`}>
      <h3>
        {title}
        {count !== undefined && <span className="muted"> {count}</span>}
      </h3>
      {children}
    </section>
  );
}

export function HiddenTextSection({ items, onJump }: { items: NormalFacts["hiddenText"]; onJump: Jump }) {
  if (!items.length) return null;
  return (
    <Section title="Hidden text warnings" count={items.length} tone="danger">
      <p className="danger-text">Text a reader cannot see but an AI would read. Treat as possible prompt injection.</p>
      <ul className="fact-list">
        {items.map((t, i) => (
          <li key={i}>
            <Badge tone="danger">{t.reason}</Badge> <span className="muted">p{t.page}</span> {preview(t.text, 160)}{" "}
            <button type="button" className="link" onClick={() => onJump({ page: t.page, box: t.box })}>
              show
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function MetadataSection({ facts }: { facts: NormalFacts }) {
  const rows = Object.entries(facts.metadata).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return (
    <Section title="Document">
      <dl className="dl-grid">
        <div className="dl-row">
          <dt>tagged</dt>
          <dd>{facts.tagged === null ? "unknown" : <Badge tone={facts.tagged ? "ok" : "warn"}>{facts.tagged ? "yes" : "no"}</Badge>}</dd>
        </div>
        {rows.map(([k, v]) => (
          <div key={k} className="dl-row">
            <dt>{k}</dt>
            <dd>{formatValue(v)}</dd>
          </div>
        ))}
        {facts.pageLabels && (
          <div className="dl-row">
            <dt>page labels</dt>
            <dd>{facts.pageLabels.join(", ")}</dd>
          </div>
        )}
      </dl>
    </Section>
  );
}

export function OutlineSection({ items, onJump }: { items: NormalFacts["outline"]; onJump: Jump }) {
  if (!items.length) return null;
  return (
    <Section title="Bookmarks" count={items.length}>
      <ul className="outline">
        {items.map((o, i) => (
          <li key={i} style={{ paddingLeft: (Math.max(1, o.level) - 1) * 16 }}>
            {o.page ? (
              <button type="button" className="link" onClick={() => onJump({ page: o.page! })}>
                {o.title}
              </button>
            ) : (
              o.title
            )}
            {o.page ? <span className="muted"> p{o.page}</span> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function AttachmentsSection({ items }: { items: NormalFacts["attachments"] }) {
  if (!items.length) return null;
  return (
    <Section title="Attachments" count={items.length}>
      <ul className="fact-list">
        {items.map((a, i) => (
          <li key={i}>
            <strong>{a.name}</strong> <span className="muted">{formatBytes(a.size)}</span>
            {a.description && <div className="muted">{a.description}</div>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function LinksSection({ facts, onJump }: { facts: NormalFacts; onJump: Jump }) {
  const items = facts.links.length ? facts.links : facts.annotations;
  if (!items.length) return null;
  return (
    <Section title={facts.links.length ? "Links" : "Annotations"} count={items.length}>
      <ul className="fact-list">
        {items.map((l, i) => (
          <li key={i}>
            <span className="muted">p{l.page}</span> {l.url ?? (l.dest !== undefined && l.dest !== null ? `go to ${formatValue(l.dest)}` : l.subtype)}{" "}
            <button type="button" className="link" onClick={() => onJump({ page: l.page, box: l.box })}>
              show
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function SignaturesSection({ sig }: { sig: NormalFacts["signatures"] }) {
  if (!sig.present && !sig.fields.length) return null;
  return (
    <Section title="Signature fields" count={sig.fields.length}>
      <ul className="fact-list">
        {sig.fields.map((s, i) => (
          <li key={i}>
            <strong>{s.name}</strong> <span className="muted">p{s.page}</span> <Badge tone={s.signed ? "ok" : "warn"}>{s.signed ? "signed" : "empty"}</Badge>
          </li>
        ))}
      </ul>
    </Section>
  );
}
