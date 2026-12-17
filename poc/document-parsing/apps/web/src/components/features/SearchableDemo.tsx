import { useEffect, useMemo, useState } from "react";
import { downloadBytes, fetchSampleResult, pdfBytes, postFeature, type PdfResult } from "../../api/features";
import { useParsedBytes, useSampleDoc } from "../../hooks/useFeatureDoc";
import type { FeatureInfo } from "../../lib/features/registry";
import { norm } from "../../lib/features/text";
import { formatMs } from "../../lib/format";
import type { FeatureCapability, Sample, StirlingDocument } from "../../types";
import { Badge } from "../common/Badge";
import { DocPages, type Mark } from "./DocPages";
import { EngineNote, FeatureFrame, SamplePicker } from "./FeatureFrame";
import { useEngineRun } from "./useEngineRun";

interface SearchableResult extends PdfResult {
  pages: Array<{ page: number; action: string; lines?: number; chars?: number }>;
  ms: number;
}

const chars = (doc: StirlingDocument | null) => (doc ? doc.blocks.reduce((n, b) => n + b.text.replace(/\s/g, "").length, 0) : 0);

export function SearchableDemo({ info, samples, cap }: { info: FeatureInfo; samples: Sample[]; cap: FeatureCapability }) {
  const [sampleId, setSampleId] = useState("scanned-letter");
  const [find, setFind] = useState("Kowalczyk");
  const before = useSampleDoc(sampleId);
  const job = useEngineRun<SearchableResult>();
  const outBytes = useMemo(() => (job.result ? pdfBytes(job.result) : null), [job.result]);
  const after = useParsedBytes(outBytes);

  useEffect(() => {
    void job.run(() => fetchSampleResult<SearchableResult>(sampleId, "searchable") as Promise<SearchableResult>, "precomputed");
  }, [sampleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const runLive = () => before.bytes && job.run(() => postFeature<SearchableResult>("searchable", before.bytes!, `${sampleId}.pdf`));
  const hits: Mark[] = (after.doc?.blocks ?? []).filter((b) => b.box && find.trim() && norm(b.text).includes(norm(find))).map((b) => ({ id: b.id, page: b.page, box: b.box!, tone: "evidence", label: b.text }));
  const ocrNote = after.doc?.facts && (after.doc.facts as { hiddenText?: Array<{ note?: string }> }).hiddenText?.find((h) => h.note)?.note;

  const controls = (
    <>
      <SamplePicker value={sampleId} options={samples} onChange={setSampleId} />
      <button type="button" className="btn btn-primary" disabled={!cap.available || job.busy || !before.bytes} onClick={runLive} title={cap.reason}>
        {job.busy ? "Running OCR..." : "Run OCR in the engine"}
      </button>
      <EngineNote {...cap} />
      <label className="fx-field">
        <span>Find in the result</span>
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} />
      </label>
      {outBytes && (
        <button type="button" className="btn" onClick={() => downloadBytes(`${sampleId}-searchable.pdf`, outBytes)}>
          Download searchable PDF
        </button>
      )}
    </>
  );

  return (
    <FeatureFrame info={info} controls={controls}>
      {(job.error || before.error) && <p className="danger-text">{job.error ?? before.error}</p>}
      <div className="fx-proof">
        <div className="fx-stat">
          <span>Before: fast mode finds</span>
          <strong>{chars(before.doc)} characters</strong>
        </div>
        <div className="fx-stat">
          <span>After: fast mode on the output finds</span>
          <strong>{after.doc ? `${chars(after.doc)} characters, ${after.doc.blocks.length} blocks` : job.result ? "parsing..." : "no output yet"}</strong>
        </div>
        <div className="fx-stat">
          <span>Output</span>
          <strong>
            {job.source && <Badge tone={job.source === "live" ? "local" : "precomputed"}>{job.source}</Badge>}{" "}
            {job.result ? `${job.result.pages.filter((p) => p.action === "ocr").length} page(s) OCR'd, ${formatMs(job.result.ms)}` : "-"}
          </strong>
        </div>
        {ocrNote && <p className="muted fx-small">Fast mode reports the new layer as {ocrNote}, so the trust card does not call it hidden text.</p>}
        {!job.result && !job.busy && <p className="muted fx-small">No precomputed output for this sample: run OCR in the engine.</p>}
      </div>
      <div className="fx-split fx-split-even">
        <DocPages loaded={before.loaded} width={440} marks={[]} caption="Input: image only" />
        <DocPages loaded={after.loaded} width={440} marks={hits} caption={`Output: invisible text layer (${hits.length} block(s) match "${find}")`} />
      </div>
    </FeatureFrame>
  );
}
