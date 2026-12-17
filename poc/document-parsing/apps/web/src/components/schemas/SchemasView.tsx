import { schemaById } from "../../lib/schemaMaps";
import type { ModelInfo } from "../../types";
import { CombinedCard } from "./CombinedCard";
import { EngineNav } from "./EngineNav";
import { EngineSchemaPage } from "./EngineSchemaPage";
import { GapList } from "./GapList";
import { WeightClasses } from "./WeightClasses";

interface Props {
  engine: string | null;
  models: ModelInfo[];
  onEngine: (id: string | null) => void;
}

export function SchemasView({ engine, models, onEngine }: Props) {
  const current = schemaById(engine);
  return (
    <main className="schemas">
      <EngineNav current={current?.id ?? null} onPick={onEngine} />
      <div className="schemas-body">
        {current ? (
          <EngineSchemaPage engine={current} />
        ) : (
          <div className="schema-overview">
            <CombinedCard />
            <GapList onEngine={onEngine} />
            <WeightClasses models={models} />
          </div>
        )}
      </div>
    </main>
  );
}
