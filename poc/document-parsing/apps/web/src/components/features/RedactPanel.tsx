import { useMemo, useState } from "react";
import { downloadBytes, pdfBytes, postFeature, type PdfResult } from "../../api/features";
import { useParsedBytes, useSampleDoc } from "../../hooks/useFeatureDoc";
import { normalizeFacts } from "../../lib/facts";
import { findTargets, KIND_LABEL, type RedactKind } from "../../lib/features/redactTargets";
import type { Box, FeatureCapability, Sample } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { EngineNote, SamplePicker } from "./FeatureFrame";
import { useEngineRun } from "./useEngineRun";

interface RedactResult extends PdfResult {
  hits: Array<{ page: number; text: string; box: Box }>;
  missed: Array<{ page: number; text: string }>;
  ocr?: { pages: Array<{ chars?: number }> };
}

const KINDS: RedactKind[] = ["email", "amount", "name"];

export function RedactPanel({ samples, cap }: { samples: Sample[]; cap: FeatureCapability }) {
  const [sampleId, setSampleId] = useState("invoice");
  const [kinds, setKinds] = useState<RedactKind[]>(["email", "amount", "name"]);
  const [ocr, setOcr] = useState(true);
  const src = useSampleDoc(sampleId);
  const targets = useMemo(() => (src.doc ? findTargets(src.doc, kinds) : []), [src.doc, kinds]);
  const job = useEngineRun<RedactResult>();
  const out = useMemo(() => (job.result ? pdfBytes(job.result) : null), [job.result]);
  const after = useParsedBytes(out);
  const afterText = after.doc?.blocks.map((b) => b.text).join(" ") ?? "";

  const toggle = (k: RedactKind) => (job.reset(), setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k])));
  const run = () => src.bytes && job.run(() => postFeature<RedactResult>("redact", src.bytes!, `${sampleId}.pdf`, { targets: JSON.stringify(targets.map((t) => ({ page: t.page, text: t.text }))) }, ocr ? "?ocr=1" : ""));
  const preview: Mark[] = job.result
    ? job.result.hits.map((h, i) => ({ id: `h${i}`, page: h.page, box: h.box, tone: "redact", label: h.text }))
    : targets.filter((t) => t.box).map((t, i) => ({ id: `t${i}`, page: t.page, box: t.box!, tone: "review", label: `${t.kind}: ${t.text} (block box; exact boxes come from the engine)` }));
  const still = after.doc ? targets.filter((t) => afterText.includes(t.text)).length : 0;
  const attBefore = src.doc ? normalizeFacts(src.doc.facts).attachments.length : 0;

  return (
    <>
      <div className="fx-controls">
        <SamplePicker value={sampleId} options={samples} onChange={(id) => (job.reset(), setSampleId(id))} />
        {KINDS.map((k) => (
          <label key={k} className="fx-check">
            <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} /> {KIND_LABEL[k]}
          </label>
        ))}
        <label className="fx-check">
          <input type="checkbox" checked={ocr} onChange={(e) => setOcr(e.target.checked)} /> OCR the redacted copy
        </label>
        <button type="button" className="btn btn-primary" disabled={!cap.available || job.busy || !targets.length} onClick={run} title={cap.reason}>
          {job.busy ? "Redacting..." : `Redact ${targets.length} span(s)`}
        </button>
        <EngineNote {...cap} />
        {out && (
          <button type="button" className="btn" onClick={() => downloadBytes(`${sampleId}-redacted.pdf`, out)}>
            Download redacted PDF
          </button>
        )}
      </div>
      {job.error && <p className="danger-text">{job.error}</p>}
      <div className="fx-split">
        <div className="fx-side fx-narrow">
          <h3>Spans from the spec <span className="muted">{targets.length}</span></h3>
          <ul className="fx-targets">
            {targets.map((t, i) => {
              const gone = after.doc && !afterText.includes(t.text);
              return (
                <li key={i}>
                  <span className={`fx-kind fx-kind-${t.kind}`}>{t.kind}</span> <code>{t.text}</code> <span className="muted">{t.block}</span>
                  {after.doc && <span className={gone ? "fx-ok" : "danger-text"}>{gone ? " gone" : " STILL PRESENT"}</span>}
                </li>
              );
            })}
          </ul>
          {job.result && (
            <div className="fx-proof-list">
              <p>
                <strong>Proof:</strong> fast mode on the output reads {afterText.replace(/\s/g, "").length} characters{ocr ? " (from the OCR pass)" : " (none: every page is an image)"}; {still ? `${still} redacted span(s) still readable` : "none of the redacted spans"}.
              </p>
              <p>Attachments: {attBefore} before, {after.doc ? normalizeFacts(after.doc.facts).attachments.length : "?"} after. {job.result.missed.length ? `${job.result.missed.length} span(s) not found on the page.` : ""}</p>
            </div>
          )}
        </div>
        <DocPages loaded={src.loaded} width={420} marks={preview} caption={job.result ? "Exact boxes the engine blacked out" : "Preview: block boxes holding each span"} />
        {after.loaded && <DocPages loaded={after.loaded} width={420} marks={[]} caption="Redacted output (image only)" />}
      </div>
    </>
  );
}
