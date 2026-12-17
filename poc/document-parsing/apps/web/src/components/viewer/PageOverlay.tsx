import { useState, type MouseEvent } from "react";
import type { FormFieldFact, HiddenTextFact } from "../../lib/facts";
import { toRect } from "../../lib/geometry";
import { blockColor } from "../../lib/palette";
import type { ViewOptions } from "../../lib/viewModel";
import type { Block, Box } from "../../types";
import { BlockShape } from "./BlockShape";
import { AcroFormShapes, HiddenTextShapes } from "./FactShapes";
import { blockHover, HoverCard, type HoverInfo } from "./HoverCard";
import { ArrowMarker, OrderArrows } from "./OrderArrows";

export interface OverlayProps {
  w: number;
  h: number;
  blocks: Block[];
  orderBlocks: Block[];
  view: ViewOptions;
  selectedId: string | null;
  flash: { box?: Box; nonce: number } | null;
  formFields: FormFieldFact[];
  hiddenText: HiddenTextFact[];
  onSelect: (id: string) => void;
}

function FlashRect({ box, w, h }: { box?: Box; w: number; h: number }) {
  const r = box ? toRect(box, w, h) : { x: 0, y: 0, width: w, height: h };
  return <rect className="flash" x={r.x - 4} y={r.y - 4} width={r.width + 8} height={r.height + 8} rx={4} />;
}

export function PageOverlay(p: OverlayProps) {
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const onBlockHover = (b: Block | null, e?: MouseEvent) => {
    if (!b || !e) return setHover(null);
    const rect = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect();
    setHover(blockHover(b, e.clientX - rect.left, e.clientY - rect.top));
  };

  return (
    <>
      <svg className="overlay" width={p.w} height={p.h} viewBox={`0 0 ${p.w} ${p.h}`}>
        <ArrowMarker />
        {p.blocks.map((b) => (
          <BlockShape
            key={b.id}
            block={b}
            w={p.w}
            h={p.h}
            color={blockColor(b, p.view.colorBy)}
            selected={b.id === p.selectedId}
            showLabel={p.view.showLabels}
            onHover={onBlockHover}
            onSelect={p.onSelect}
          />
        ))}
        <AcroFormShapes fields={p.formFields} w={p.w} h={p.h} onHover={setHover} />
        <HiddenTextShapes items={p.hiddenText} w={p.w} h={p.h} onHover={setHover} />
        {p.view.showOrder && <OrderArrows blocks={p.orderBlocks} w={p.w} h={p.h} />}
        {p.flash && <FlashRect key={p.flash.nonce} box={p.flash.box} w={p.w} h={p.h} />}
      </svg>
      {hover && <HoverCard info={hover} pageWidth={p.w} pageHeight={p.h} />}
    </>
  );
}
