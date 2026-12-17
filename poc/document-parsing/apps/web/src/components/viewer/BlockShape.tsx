import type { MouseEvent } from "react";
import { cellRects, labelPosition, toRect } from "../../lib/geometry";
import { inkOn, typeLabel } from "../../lib/palette";
import type { Block } from "../../types";

const CHIP_H = 14;

interface Props {
  block: Block;
  w: number;
  h: number;
  color: string;
  selected: boolean;
  showLabel: boolean;
  onHover: (b: Block | null, e?: MouseEvent) => void;
  onSelect: (id: string) => void;
}

function CellGrid({ block, w, h, color }: { block: Block; w: number; h: number; color: string }) {
  return (
    <g className="cell-grid" pointerEvents="none">
      {cellRects(block, w, h).map((r) => (
        <rect key={`${r.cell.row}:${r.cell.col}`} x={r.x} y={r.y} width={r.width} height={r.height} stroke={color} fill={r.cell.header ? color : "none"} fillOpacity={0.12} />
      ))}
    </g>
  );
}

function Chip({ x, y, text, color }: { x: number; y: number; text: string; color: string }) {
  const width = text.length * 5.6 + 8;
  return (
    <g className="chip" pointerEvents="none">
      <rect x={x} y={y} width={width} height={CHIP_H} rx={3} fill={color} />
      <text x={x + 4} y={y + 10.5} fill={inkOn(color)}>
        {text}
      </text>
    </g>
  );
}

export function BlockShape({ block, w, h, color, selected, showLabel, onHover, onSelect }: Props) {
  if (!block.box) return null;
  const r = toRect(block.box, w, h);
  const chip = labelPosition(r, CHIP_H);
  return (
    <g className={`block ${selected ? "selected" : ""}`}>
      <rect
        x={r.x}
        y={r.y}
        width={r.width}
        height={r.height}
        stroke={color}
        fill={color}
        className="block-rect"
        onMouseMove={(e) => onHover(block, e)}
        onMouseLeave={() => onHover(null)}
        onClick={() => onSelect(block.id)}
      />
      {block.type === "table" && <CellGrid block={block} w={w} h={h} color={color} />}
      {showLabel && <Chip x={chip.x} y={chip.y} text={`${block.order} ${typeLabel(block.type)}`} color={color} />}
    </g>
  );
}
