import { useMemo, useState } from "react";
import { postFeatureJson } from "../../api/features";
import { useSampleDoc } from "../../hooks/useFeatureDoc";
import { extract, toSpecFields, type ExtractSchema, type Extracted } from "../../lib/features/extractor";
import { PRESETS } from "../../lib/features/presets";
import { guardHidden } from "../../lib/features/ragGuard";
import type { FeatureInfo } from "../../lib/features/registry";
import type { FeatureCapability, Sample, StirlingDocument } from "../../types";
import { DocPages, type Mark } from "./DocPages";
import { ExtractResults, type Row } from "./ExtractResults";
import { FeatureFrame, SamplePicker } from "./FeatureFrame";

function parseSchema(text: string): { schema: ExtractSchema | null; error: string | null } {
  try {
    const s = JSON.parse(text) as ExtractSchema;
    return s && typeof s.properties === "object" ? { schema: s, error: null } : { schema: null, error: "The schema needs a properties object" };
  } catch (e) {
    return { schema: null, error: (e as Error).message };
  }
}

// LLM answers carry a block id only, so the citation is the block and confidence is unknown.
function fromLlm(doc: StirlingDocument, out: Record<string, { value: unknown; block?: string }>): Row[] {
  return Object.entries(out).map(([name, v]) => {
    const b = doc.blocks.find((x) => x.id === v?.block);
    return { name, value: v?.value ?? null, confidence: 0.5, method: "LLM (uncalibrated)", evidence: b ? [{ block: b.id, page: b.page, box: b.box }] : [] } as Row;
  });
}

export function ExtractDemo({ info, samples, llm }: { info: FeatureInfo; samples: Sample[]; llm: FeatureCapability }) {
  const [presetId, setPresetId] = useState(PRESETS[0].id);
  const [sampleId, setSampleId] = useState(PRESETS[0].sample);
  const [text, setText] = useState(JSON.stringify(PRESETS[0].schema, null, 2));
  const [threshold, setThreshold] = useState(0.75);
  const [active, setActive] = useState<string | null>(null);
  const [useLlm, setUseLlm] = useState(false);
  const [llmRows, setLlmRows] = useState<{ rows: Row[] | null; error: string | null; busy: boolean }>({ rows: null, error: null, busy: false });
  const { loaded, doc, error } = useSampleDoc(sampleId);
  const { schema, error: schemaError } = useMemo(() => parseSchema(text), [text]);
  const rows: Row[] = useMemo(() => (doc && schema ? extract(doc, schema) : []), [doc, schema]);
  const shown = useLlm && llmRows.rows ? llmRows.rows : rows;

  const choosePreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id)!;
    setPresetId(id), setSampleId(p.sample), setText(JSON.stringify(p.schema, null, 2)), setActive(null), setLlmRows({ rows: null, error: null, busy: false });
  };
  const runLlm = async () => {
    if (!doc || !schema) return;
    setUseLlm(true), setLlmRows({ rows: null, error: null, busy: true });
    try {
      const res = await postFeatureJson<{ fields: Record<string, { value: unknown; block?: string }> }>("extract-llm", { schema, blocks: guardHidden(doc).safe.blocks.map((b) => ({ id: b.id, text: b.text })) });
      setLlmRows({ rows: fromLlm(doc, res.fields), error: null, busy: false });
    } catch (e) {
      setLlmRows({ rows: null, error: (e as Error).message, busy: false });
    }
  };
  const marks: Mark[] = shown.flatMap((r) => r.evidence.filter((e) => e.box).map((e, k) => ({ id: k ? `${r.name}#${k}` : r.name, page: e.page, box: e.box!, tone: r.confidence < threshold ? "review" : "evidence", label: `${r.name}: ${r.method}` }) as Mark));
  const fields = useMemo(() => toSpecFields(shown.filter((r) => r.value !== null) as Extracted[]), [shown]);

  const controls = (
    <>
      <SamplePicker label="Preset schema" value={presetId} options={PRESETS.map((p) => ({ id: p.id, title: p.label }))} onChange={choosePreset} />
      <SamplePicker value={sampleId} options={samples} onChange={(id) => (setSampleId(id), setActive(null))} />
      <label className="fx-field">
        <span>Review below {threshold.toFixed(2)}</span>
        <input type="range" min={0.5} max={0.95} step={0.01} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
      </label>
      <div className="fx-toggle">
        <button type="button" className={`btn btn-sm ${!useLlm ? "btn-primary" : ""}`} onClick={() => setUseLlm(false)}>
          Rules
        </button>
        <button type="button" className={`btn btn-sm ${useLlm ? "btn-primary" : ""}`} disabled={!llm.available || llmRows.busy} title={llm.available ? `LLM via the engine (${llm.model ?? "configured model"})` : llm.reason} onClick={runLlm}>
          {llmRows.busy ? "Asking LLM..." : "LLM"}
        </button>
        {!llm.available && <span className="muted fx-small">LLM off: {llm.reason}</span>}
      </div>
    </>
  );

  return (
    <FeatureFrame info={info} controls={controls}>
      {(error || llmRows.error) && <p className="danger-text">{error ?? llmRows.error}</p>}
      <div className="fx-split">
        <DocPages loaded={loaded} width={500} marks={marks} activeId={active} onMark={(id) => setActive(id.split("#")[0])} />
        <div className="fx-side">
          <ExtractResults rows={shown} threshold={threshold} active={active} onPick={setActive} />
          <details className="fx-details" open>
            <summary>Schema (editable JSON Schema)</summary>
            <textarea className="fx-schema" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} rows={14} />
            {schemaError && <p className="danger-text">Schema error: {schemaError}</p>}
          </details>
          <details className="fx-details">
            <summary>Spec output: fields</summary>
            <pre className="fx-json">{JSON.stringify(fields, null, 2)}</pre>
          </details>
        </div>
      </div>
    </FeatureFrame>
  );
}
