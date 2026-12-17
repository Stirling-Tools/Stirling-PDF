import { formatConfidence, preview } from "../../lib/format";
import { typeLabel } from "../../lib/palette";
import type { Block } from "../../types";

export interface HoverInfo {
  x: number;
  y: number;
  title: string;
  rows: Array<[string, string]>;
  text?: string;
}

export function blockHover(b: Block, x: number, y: number): HoverInfo {
  const rows: Array<[string, string]> = [
    ["Order", String(b.order)],
    ["Confidence", formatConfidence(b.confidence)],
    ["Engine", b.engine ?? "n/a"],
    ["Box source", b.boxSource ?? "n/a"],
  ];
  if (b.level) rows.splice(1, 0, ["Level", String(b.level)]);
  if (b.cells?.length) rows.push(["Cells", String(b.cells.length)]);
  return { x, y, title: typeLabel(b.type), rows, text: preview(b.text, 220) };
}

const CARD_W = 260;
const CARD_H = 170;

// Kept inside the page so the scroll pane never clips it.
export function HoverCard({ info, pageWidth, pageHeight }: { info: HoverInfo; pageWidth: number; pageHeight: number }) {
  const left = Math.max(4, Math.min(info.x + 14, pageWidth - CARD_W - 4));
  const below = info.y + 14 + CARD_H < pageHeight;
  const style = below ? { left, top: info.y + 14 } : { left, bottom: pageHeight - info.y + 14 };
  return (
    <div className="hovercard" style={style} role="tooltip">
      <div className="hovercard-title">{info.title}</div>
      {info.text && <div className="hovercard-text">{info.text}</div>}
      <dl>
        {info.rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
