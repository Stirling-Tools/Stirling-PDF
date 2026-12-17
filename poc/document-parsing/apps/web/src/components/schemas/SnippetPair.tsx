import type { EngineSchema } from "../../lib/schemaMaps";

export function SnippetPair({ engine }: { engine: EngineSchema }) {
  return (
    <div className="snippet-pair">
      <figure className="snippet">
        <figcaption>
          Native <span className="muted">{engine.format}</span>
        </figcaption>
        <pre>{engine.nativeSnippet}</pre>
      </figure>
      <div className="snippet-arrow" aria-hidden>
        &rarr;
      </div>
      <figure className="snippet snippet-ours">
        <figcaption>
          stirling.document v1 <span className="muted">our spec</span>
        </figcaption>
        <pre>{engine.oursSnippet}</pre>
      </figure>
    </div>
  );
}
