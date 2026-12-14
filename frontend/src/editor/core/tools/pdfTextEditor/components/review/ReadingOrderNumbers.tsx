import { useMemo } from "react";
import type {
  ReadingOrderControl,
  UnitTarget,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";
import { cssString } from "@editor/tools/pdfTextEditor/util/cssString";

const TEST_IDS: Record<UnitTarget["kind"], string> = {
  text: "pdf-editor-run",
  image: "pdf-editor-image",
  graphic: "pdf-editor-shape",
};

/**
 * Numbers each unit of the reading order the review panel lists at the
 * corner of what first shows it on the page. A stylesheet keyed on test ids,
 * as ReviewXray is, since the viewer mounts pages as it scrolls.
 */
export function ReadingOrderNumbers({
  control,
}: {
  control: ReadingOrderControl | null;
}) {
  const rows = control?.rows;
  const css = useMemo(
    () =>
      (rows ?? [])
        .flatMap(({ target }, index) =>
          target ? [numberRule(target, index + 1)] : [],
        )
        .join("\n"),
    [rows],
  );
  if (!control) return null;
  return <style data-testid="pdf-editor-reading-order-numbers">{css}</style>;
}

function numberRule(target: UnitTarget, position: number): string {
  const selector = `[data-testid="${CSS.escape(`${TEST_IDS[target.kind]}-${target.id}`)}"]`;
  return [
    // The overlays clip their box; the number sits over its corner.
    `${selector}{overflow:visible !important;}`,
    `${selector}::before{content:${cssString(String(position))};position:absolute;left:0;top:0;` +
      `transform:translate(-50%,-50%);min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;` +
      `border-radius:8px;font:600 10px/16px var(--mantine-font-family, system-ui);text-align:center;` +
      `background:var(--c-primary);color:var(--c-text-on-primary);` +
      // The overlay paints its own text transparent, over the rendered page.
      `-webkit-text-fill-color:currentColor;pointer-events:none;z-index:6;}`,
  ].join("\n");
}
