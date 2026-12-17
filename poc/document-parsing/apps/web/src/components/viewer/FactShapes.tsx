import type { MouseEvent } from "react";
import type { FormFieldFact, HiddenTextFact } from "../../lib/facts";
import { formatValue } from "../../lib/facts";
import { toRect } from "../../lib/geometry";
import type { HoverInfo } from "./HoverCard";

type Hover = (info: HoverInfo | null) => void;

function at(e: MouseEvent, title: string, rows: Array<[string, string]>, text?: string): HoverInfo {
  const svg = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
  return { x: e.clientX - svg.left, y: e.clientY - svg.top, title, rows, text };
}

export function AcroFormShapes({ fields, w, h, onHover }: { fields: FormFieldFact[]; w: number; h: number; onHover: Hover }) {
  return (
    <g className="acroform-fields">
      {fields.map((f, i) => {
        const r = toRect(f.box!, w, h);
        const rows: Array<[string, string]> = [["Kind", f.type], ["Value", formatValue(f.value)], ["Source", "AcroForm (PDF native)"]];
        return (
          <rect key={`${f.name}-${i}`} x={r.x} y={r.y} width={r.width} height={r.height} onMouseMove={(e) => onHover(at(e, `Form field: ${f.name}`, rows))} onMouseLeave={() => onHover(null)} />
        );
      })}
    </g>
  );
}

export function HiddenTextShapes({ items, w, h, onHover }: { items: HiddenTextFact[]; w: number; h: number; onHover: Hover }) {
  return (
    <g className="hidden-text">
      {items.map((t, i) => {
        const r = toRect(t.box!, w, h);
        return (
          <g key={i}>
            <rect x={r.x} y={r.y} width={Math.max(r.width, 4)} height={Math.max(r.height, 4)} onMouseMove={(e) => onHover(at(e, `Hidden text (${t.reason})`, [["Page", String(t.page)]], t.text))} onMouseLeave={() => onHover(null)} />
            <text x={r.x} y={Math.max(10, r.y - 3)}>
              hidden: {t.reason}
            </text>
          </g>
        );
      })}
    </g>
  );
}
