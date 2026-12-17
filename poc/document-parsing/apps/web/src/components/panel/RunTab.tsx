import { formatMs } from "../../lib/format";
import { orderSequences } from "../../lib/viewModel";
import { Section } from "./FactsSections";
import { EngineChip, OrderCompare, PageTable, TierStrip } from "./RunSections";
import type { TabProps } from "./tabTypes";

export function RunTab({ doc, onJump }: TabProps) {
  const run = doc.run ?? {};
  const pages = [...doc.pages].sort((a, b) => a.page - b.page);
  const notes = Array.isArray(run.notes) ? run.notes : [];
  const engines = Array.isArray(run.engines) && run.engines.length ? run.engines : [...new Set(pages.map((p) => p.engine))];
  return (
    <div className="tab-body">
      <Section title="Run">
        <dl className="dl-grid">
          <div className="dl-row"><dt>mode</dt><dd>{run.mode ?? "n/a"}</dd></div>
          <div className="dl-row"><dt>runtime</dt><dd>{run.runtime ?? "n/a"}</dd></div>
          <div className="dl-row"><dt>total</dt><dd>{formatMs(run.totalMs)}</dd></div>
          <div className="dl-row">
            <dt>engines</dt>
            <dd className="chips">{engines.map((e) => <EngineChip key={e} engine={e} />)}</dd>
          </div>
        </dl>
      </Section>
      {notes.length > 0 && (
        <Section title="Notes" count={notes.length}>
          <ul className="notes">{notes.map((n, i) => <li key={i} className={n.startsWith("Schema check") ? "danger-text" : ""}>{n}</li>)}</ul>
        </Section>
      )}
      <Section title="Which tier handled each page">
        <TierStrip pages={pages} onJump={onJump} />
        <PageTable pages={pages} onJump={onJump} />
      </Section>
      <OrderCompare orders={orderSequences(doc)} />
    </div>
  );
}
