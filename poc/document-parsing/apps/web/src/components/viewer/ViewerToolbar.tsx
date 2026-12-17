import type { ViewOptions } from "../../lib/viewModel";
import type { ColorBy } from "../../types";
import { Segmented } from "../common/Segmented";

interface Props {
  view: ViewOptions;
  onView: (v: ViewOptions) => void;
  orderKeys: string[];
}

const COLOR_BY = [
  { id: "type" as ColorBy, label: "Type" },
  { id: "engine" as ColorBy, label: "Engine" },
  { id: "confidence" as ColorBy, label: "Confidence" },
];

function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function ViewerToolbar({ view, onView, orderKeys }: Props) {
  const set = (patch: Partial<ViewOptions>) => onView({ ...view, ...patch });
  return (
    <div className="viewer-toolbar">
      <span className="control-label">Colour by</span>
      <Segmented size="sm" label="Colour by" value={view.colorBy} options={COLOR_BY} onChange={(colorBy) => set({ colorBy })} />
      <Check label="Labels" checked={view.showLabels} onChange={(showLabels) => set({ showLabels })} />
      <Check label="Order arrows" checked={view.showOrder} onChange={(showOrder) => set({ showOrder })} />
      {orderKeys.length > 0 && (
        <select className="select-sm" value={view.orderKey ?? ""} onChange={(e) => set({ orderKey: e.target.value || null, showOrder: true })} aria-label="Reading order source">
          <option value="">Order: final</option>
          {orderKeys.map((k) => (
            <option key={k} value={k}>
              Order: {k}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
