import { orderSegments } from "../../lib/geometry";
import type { Block } from "../../types";

export function ArrowMarker() {
  return (
    <defs>
      <marker id="order-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#1d2433" />
      </marker>
    </defs>
  );
}

export function OrderArrows({ blocks, w, h }: { blocks: Block[]; w: number; h: number }) {
  return (
    <g className="order-arrows" pointerEvents="none">
      {orderSegments(blocks, w, h).map((s, i) => (
        <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} markerEnd="url(#order-arrow)" />
      ))}
    </g>
  );
}
