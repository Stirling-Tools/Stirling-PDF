import { modeInfo } from "../../lib/modes";
import { splitByFit } from "../../lib/sampleFit";
import type { ModeId, Sample } from "../../types";
import { Empty } from "../common/Feedback";
import { SampleCard } from "./SampleCard";
import { UploadDrop } from "./UploadDrop";

interface Props {
  samples: Sample[] | null;
  error: string | null;
  selectedId: string | null;
  uploadName: string | null;
  mode: ModeId;
  showAll: boolean;
  onShowAll: (v: boolean) => void;
  onPick: (s: Sample) => void;
  onUpload: (f: File) => void;
}

function SampleList({ items, fit, selectedId, onPick }: { items: Sample[]; fit: string | null; selectedId: string | null; onPick: (s: Sample) => void }) {
  return (
    <div className="sample-list">
      {items.map((s) => (
        <SampleCard key={s.id} sample={s} fit={fit} selected={s.id === selectedId} onPick={onPick} />
      ))}
    </div>
  );
}

export function SampleRail({ samples, error, selectedId, uploadName, mode, showAll, onShowAll, onPick, onUpload }: Props) {
  const { fit, rest } = splitByFit(samples ?? [], mode);
  const label = modeInfo(mode).label;
  return (
    <aside className="rail">
      <UploadDrop onFile={onUpload} current={uploadName} />
      <div className="rail-heading-row">
        <h2 className="rail-heading">Fits {label}</h2>
        {rest.length > 0 && (
          <button type="button" className="link-btn" onClick={() => onShowAll(!showAll)} aria-pressed={showAll}>
            {showAll ? "Hide others" : `Show all ${fit.length + rest.length}`}
          </button>
        )}
      </div>
      {error && <Empty>Samples unavailable: {error}</Empty>}
      {samples && !samples.length && <Empty>No samples yet. Generate them in samples/.</Empty>}
      {!samples && !error && <Empty>Loading samples...</Empty>}
      {samples && samples.length > 0 && !fit.length && <Empty>No sample is tagged for {label}. Showing all.</Empty>}
      <SampleList items={fit} fit={label} selectedId={selectedId} onPick={onPick} />
      {(showAll || !fit.length) && rest.length > 0 && (
        <>
          {fit.length > 0 && <h3 className="rail-subheading">Other samples</h3>}
          <SampleList items={rest} fit={null} selectedId={selectedId} onPick={onPick} />
        </>
      )}
    </aside>
  );
}
