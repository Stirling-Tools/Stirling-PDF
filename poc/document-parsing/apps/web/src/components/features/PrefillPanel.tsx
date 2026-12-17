import { useMemo } from "react";
import { downloadBytes, pdfBytes, postFeature, type PdfResult } from "../../api/features";
import { useParsedBytes, useSampleDoc } from "../../hooks/useFeatureDoc";
import { formatValue, normalizeFacts } from "../../lib/facts";
import { prefillPlan } from "../../lib/features/prefill";
import type { FeatureCapability } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { EngineNote } from "./FeatureFrame";
import { useEngineRun } from "./useEngineRun";

export function PrefillPanel({ cap }: { cap: FeatureCapability }) {
  const invoice = useSampleDoc("invoice");
  const form = useSampleDoc("form");
  const plan = useMemo(() => (invoice.doc && form.doc ? prefillPlan(invoice.doc, normalizeFacts(form.doc.facts).formFields) : []), [invoice.doc, form.doc]);
  const job = useEngineRun<PdfResult>();
  const out = useMemo(() => (job.result ? pdfBytes(job.result) : null), [job.result]);
  const filled = useParsedBytes(out);
  const now = new Map((filled.doc ? normalizeFacts(filled.doc.facts).formFields : []).map((f) => [f.name, String(f.value ?? "")]));
  const marks: Mark[] = plan.flatMap((r) => (r.source?.evidence[0]?.box ? [{ id: r.field, page: r.source.evidence[0].page, box: r.source.evidence[0].box, tone: "evidence", label: `${r.field} <- ${r.source.method}` } as Mark] : []));
  const run = () => form.bytes && job.run(() => postFeature<PdfResult>("fill", form.bytes!, "form.pdf", { values: JSON.stringify(Object.fromEntries(plan.map((r) => [r.field, r.after]))) }));

  return (
    <>
      <div className="fx-controls">
        <span className="muted">Source: the invoice. Target: the supplier onboarding form (AcroForm).</span>
        <button type="button" className="btn btn-primary" disabled={!cap.available || job.busy || !plan.length} onClick={run} title={cap.reason}>
          {job.busy ? "Filling..." : "Pre-fill the form"}
        </button>
        <EngineNote {...cap} />
        {out && (
          <button type="button" className="btn" onClick={() => downloadBytes("form-prefilled.pdf", out)}>
            Download filled form
          </button>
        )}
      </div>
      {job.error && <p className="danger-text">{job.error}</p>}
      <div className="fx-split">
        <DocPages loaded={invoice.loaded} width={380} marks={marks} caption="Invoice: where each value came from" />
        <div className="fx-side fx-narrow">
          <table className="fx-table">
            <thead>
              <tr>
                <th>Form field</th>
                <th>Now</th>
                <th>Pre-filled</th>
                {filled.doc && <th>Re-read</th>}
              </tr>
            </thead>
            <tbody>
              {plan.map((r) => (
                <tr key={r.field}>
                  <td>
                    <code>{r.field}</code>
                  </td>
                  <td className="muted">{formatValue(r.before)}</td>
                  <td title={r.source ? `${r.source.method}, confidence ${r.source.confidence}` : "no source: cleared"}>{r.after || <span className="muted">cleared</span>}</td>
                  {filled.doc && <td className={now.get(r.field) === r.after ? "fx-ok" : "danger-text"}>{now.get(r.field) === r.after ? "ok" : `got "${now.get(r.field)}"`}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted fx-small">Text fields with no source are cleared so no previous supplier's data survives; checkboxes and the signature field are left alone.</p>
        </div>
        <DocPages loaded={filled.loaded ?? form.loaded} width={380} marks={[]} caption={filled.loaded ? "Filled form (from the engine)" : "The form today"} />
      </div>
    </>
  );
}
