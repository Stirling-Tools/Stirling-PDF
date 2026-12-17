import { PIPE_BRANCHES, PIPE_MAIN, PIPE_TAIL, type PipeNode } from "../../lib/architecture";

function Box({ n, when }: { n: PipeNode; when?: string }) {
  return (
    <div className={`pipe-node pipe-${n.tier}`}>
      {when && <span className="pipe-when">{when}</span>}
      <strong>{n.label}</strong>
      <span>{n.sub}</span>
    </div>
  );
}

const Arrow = () => (
  <span className="pipe-arrow" aria-hidden>
    &rarr;
  </span>
);

// Left to right: rules, then flagged pages fan out to stages, then our merge and assembly.
export function PipelineDiagram() {
  return (
    <div className="pipe" role="img" aria-label="Pipeline: page check, fast tier, OCR, table, form and vision branches, merge, reading order, assembly, spec, views">
      <div className="pipe-col">
        <div className="pipe-node pipe-input">
          <strong>PDF</strong>
        </div>
      </div>
      <Arrow />
      {PIPE_MAIN.map((n) => (
        <div key={n.id} className="pipe-step">
          <Box n={n} />
          <Arrow />
        </div>
      ))}
      <div className="pipe-branches">
        <div className="pipe-node pipe-keep">
          <span className="pipe-when">healthy page</span>
          <strong>Keep</strong>
          <span>no model runs</span>
        </div>
        {PIPE_BRANCHES.map((b) => (
          <Box key={b.id} n={b} when={b.when} />
        ))}
      </div>
      <Arrow />
      <div className="pipe-tail">
        {PIPE_TAIL.map((n, i) => (
          <div key={n.id} className="pipe-step">
            {i > 0 && <span className="pipe-arrow down" aria-hidden>&darr;</span>}
            <Box n={n} />
          </div>
        ))}
      </div>
    </div>
  );
}
