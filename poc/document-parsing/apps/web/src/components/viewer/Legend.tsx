import { normalizeFacts } from "../../lib/facts";
import { CONFIDENCE_BANDS, engineColor, TYPE_COLORS, typeLabel } from "../../lib/palette";
import { engineCounts, LAYER_ACROFORM, LAYER_HIDDEN, typeCounts, type ViewOptions } from "../../lib/viewModel";
import type { BlockType, StirlingDocument } from "../../types";
import { Swatch } from "../common/Badge";

interface Props {
  doc: StirlingDocument;
  view: ViewOptions;
  onToggle: (key: string) => void;
}

function Toggle({ id, label, color, count, hidden, onToggle }: { id: string; label: string; color: string; count?: number; hidden: boolean; onToggle: (k: string) => void }) {
  return (
    <button type="button" className={`legend-item ${hidden ? "off" : ""}`} onClick={() => onToggle(id)} title={hidden ? "Show" : "Hide"}>
      <Swatch color={color} />
      {label}
      {count !== undefined && <span className="muted">{count}</span>}
    </button>
  );
}

function Static({ label, color, count }: { label: string; color: string; count?: number }) {
  return (
    <span className="legend-item static">
      <Swatch color={color} />
      {label}
      {count !== undefined && <span className="muted">{count}</span>}
    </span>
  );
}

function LayerToggles({ doc, view, onToggle }: Props) {
  const facts = normalizeFacts(doc.facts);
  const fields = facts.formFields.filter((f) => f.box).length;
  const hidden = facts.hiddenText.filter((t) => t.box).length;
  return (
    <>
      {fields > 0 && <Toggle id={LAYER_ACROFORM} label="AcroForm fields" color="#009988" count={fields} hidden={view.hidden.includes(LAYER_ACROFORM)} onToggle={onToggle} />}
      {hidden > 0 && <Toggle id={LAYER_HIDDEN} label="Hidden text" color="#CC3311" count={hidden} hidden={view.hidden.includes(LAYER_HIDDEN)} onToggle={onToggle} />}
    </>
  );
}

// Type chips always toggle visibility; engine and confidence keys are read-only.
export function Legend(props: Props) {
  const { doc, view, onToggle } = props;
  const types = typeCounts(doc.blocks).map(([t, n]) => (
    <Toggle key={t} id={t} label={typeLabel(t)} color={TYPE_COLORS[t as BlockType] ?? "#777"} count={n} hidden={view.hidden.includes(t)} onToggle={onToggle} />
  ));
  const keys =
    view.colorBy === "engine"
      ? engineCounts(doc.blocks).map(([e, n]) => <Static key={e} label={e} color={engineColor(e)} count={n} />)
      : view.colorBy === "confidence"
        ? CONFIDENCE_BANDS.map((b) => <Static key={b.id} label={b.label} color={b.color} />)
        : null;
  return (
    <div className="legend">
      {keys && <div className="legend-row">{keys}</div>}
      <div className="legend-row">
        {types}
        <LayerToggles {...props} />
      </div>
    </div>
  );
}
