import { useEffect, useState } from "react";
import { fetchSampleResult, postFeature } from "../../api/features";
import { useSampleDoc } from "../../hooks/useFeatureDoc";
import { normalizeFacts } from "../../lib/facts";
import type { FeatureInfo } from "../../lib/features/registry";
import { trustRows, xmlAmounts, type EngineTrust, type TrustRow } from "../../lib/features/trust";
import type { FeatureCapability, Sample } from "../../types";
import { Badge } from "../common/Badge";
import { DocPages, type Mark } from "./DocPages";
import { EngineNote, FeatureFrame, SamplePicker } from "./FeatureFrame";
import { useEngineRun } from "./useEngineRun";

const TONE = { ok: "ok", warn: "warn", risk: "danger", info: "neutral" } as const;

function Row({ r }: { r: TrustRow }) {
  return (
    <div className={`fx-trust-row fx-trust-${r.level}`}>
      <span className="fx-trust-label">{r.label}</span>
      <Badge tone={TONE[r.level]}>{r.level}</Badge>
      <span className="fx-trust-value">{r.value}</span>
      {r.detail && (
        <ul className="fx-trust-detail">
          {r.detail.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TrustDemo({ info, samples, cap }: { info: FeatureInfo; samples: Sample[]; cap: FeatureCapability }) {
  const [sampleId, setSampleId] = useState("attachments");
  const { loaded, doc, bytes, error } = useSampleDoc(sampleId);
  const eng = useEngineRun<EngineTrust>();
  useEffect(() => {
    void eng.run(() => fetchSampleResult<EngineTrust>(sampleId, "trust") as Promise<EngineTrust>, "precomputed");
  }, [sampleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = doc ? trustRows(doc, eng.result) : [];
  const visible = doc?.blocks.map((b) => b.text).join(" ") ?? "";
  const xml = eng.result?.attachments.find((a) => a.kind === "xml");
  const amounts = xml?.preview ? xmlAmounts(xml.preview, visible) : [];
  const marks: Mark[] = doc ? normalizeFacts(doc.facts).hiddenText.filter((h) => h.box).map((h, i) => ({ id: `h${i}`, page: h.page, box: h.box!, tone: "hidden", label: `${h.reason}: ${h.text}` })) : [];
  const risks = rows.filter((r) => r.level === "risk").length;

  const controls = (
    <>
      <SamplePicker value={sampleId} options={samples} onChange={setSampleId} />
      <button type="button" className="btn" disabled={!cap.available || !bytes || eng.busy} onClick={() => bytes && eng.run(() => postFeature<EngineTrust>("trust", bytes, `${sampleId}.pdf`))} title={cap.reason}>
        Re-check in the engine
      </button>
      <EngineNote {...cap} />
    </>
  );

  return (
    <FeatureFrame info={info} controls={controls}>
      {(error || eng.error) && <p className="danger-text">{error ?? eng.error}</p>}
      <div className="fx-split">
        <DocPages loaded={loaded} width={440} marks={marks} caption={marks.length ? "Red boxes: text a reader cannot see" : undefined} />
        <div className="fx-side">
          <div className={`fx-trust-card ${risks ? "has-risk" : ""}`}>
            <div className="fx-trust-head">
              <h3>Trust card: {sampleId}</h3>
              <Badge tone={risks ? "danger" : "ok"}>{risks ? `${risks} risk(s)` : "no risks found"}</Badge>
              {eng.source && <Badge tone={eng.source === "live" ? "local" : "precomputed"}>engine facts {eng.source}</Badge>}
            </div>
            {rows.map((r) => (
              <Row key={r.label} r={r} />
            ))}
            {!eng.result && !eng.busy && <p className="muted fx-small">No engine facts: fonts and attachment bytes need the engine.</p>}
          </div>
          {xml && (
            <div className="fx-xml">
              <h3>
                Embedded {xml.root} <span className="muted">{xml.name}, {xml.size} bytes</span>
              </h3>
              {amounts.length > 0 && (
                <table className="fx-table">
                  <tbody>
                    {amounts.map((a, i) => (
                      <tr key={i}>
                        <td>
                          <code>{a.tag}</code>
                        </td>
                        <td>{a.value}</td>
                        <td className={a.visible ? "fx-ok" : "danger-text"}>{a.visible ? "matches the page" : "NOT on the page"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <details>
                <summary>XML</summary>
                <pre className="fx-json">{xml.preview}</pre>
              </details>
            </div>
          )}
        </div>
      </div>
    </FeatureFrame>
  );
}
