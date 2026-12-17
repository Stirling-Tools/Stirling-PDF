import type { Sample } from "../../types";
import { Thumbnail } from "./Thumbnail";

interface Props {
  sample: Sample;
  selected: boolean;
  fit: string | null;
  onPick: (s: Sample) => void;
}

export function SampleCard({ sample, selected, fit, onPick }: Props) {
  return (
    <button type="button" className={`sample-card ${selected ? "selected" : ""} ${fit ? "" : "unfit"}`} onClick={() => onPick(sample)} title={sample.description}>
      <Thumbnail sampleId={sample.id} alt={`${sample.title} page 1`} />
      <div className="sample-meta">
        <div className="sample-title">
          {sample.title}
          {sample.pages ? <span className="muted"> {sample.pages}p</span> : null}
        </div>
        {fit && <span className="fit-tag">fits {fit}</span>}
        <div className="tags">
          {sample.tags.slice(0, fit ? 2 : 3).map((t) => (
            <span key={t} className="tag">
              {t}
            </span>
          ))}
        </div>
      </div>
    </button>
  );
}
