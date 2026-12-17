import { useState } from "react";
import type { EngineSchema, MapStatus } from "../../lib/schemaMaps";
import { TierBadge } from "../topbar/TierBadge";
import { MappingTable } from "./MappingTable";
import { SnippetPair } from "./SnippetPair";
import { SummaryBar } from "./SummaryBar";
import { tierOfSchema } from "./tierOfSchema";

export function EngineSchemaPage({ engine }: { engine: EngineSchema }) {
  const [filter, setFilter] = useState<MapStatus | null>(null);
  return (
    <article className="schema-page" key={engine.id}>
      <header className="schema-head">
        <div className="schema-title">
          <TierBadge tier={tierOfSchema(engine)} />
          <h2>{engine.name}</h2>
        </div>
        <p>{engine.summary}</p>
        <div className="schema-sources">
          Field names read from: {engine.sources.join("; ")}
        </div>
      </header>
      <SummaryBar rows={engine.rows} filter={filter} onFilter={setFilter} />
      <SnippetPair engine={engine} />
      <p className="muted small">Field names come from the sources above; values in the snippets are illustrative.</p>
      <MappingTable rows={engine.rows} filter={filter} />
    </article>
  );
}
