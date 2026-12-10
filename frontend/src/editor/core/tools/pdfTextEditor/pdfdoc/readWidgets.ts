import type { WidgetAnnotation } from "@editor/tools/pdfTextEditor/model/WidgetAnnotation";
import {
  annotationsByPage,
  holderKey,
  shownArea,
} from "@editor/tools/pdfTextEditor/pdfdoc/readLinks";
import type { RawPdf } from "@editor/tools/pdfTextEditor/pdfdoc/raw";
import { decodeTextString } from "@editor/tools/pdfTextEditor/pdfdoc/textString";

const MAX_FIELD_DEPTH = 32;

/**
 * The widget annotations of each page, by page index, that PDF/UA-1 7.18.4
 * wants in a Form element: those the page's /Annots references and a reader
 * shows. `treeRoot` resolves the element each is given to; null for a file
 * with no structure tree. Pages with none are left out.
 */
export function readWidgets(
  pdf: RawPdf,
  treeRoot: number | null,
): Map<number, WidgetAnnotation[]> {
  const byPage = annotationsByPage(pdf, (num, position) =>
    readWidget(pdf, num, position, treeRoot),
  );
  const widgetCounts = new Map<number, number>();
  for (const widgets of byPage.values()) {
    for (const { field } of widgets) {
      widgetCounts.set(field, (widgetCounts.get(field) ?? 0) + 1);
    }
  }
  return new Map(
    [...byPage].map(([pageIndex, widgets]) => [
      pageIndex,
      widgets.map((widget) => ({
        ...widget,
        fieldShared: (widgetCounts.get(widget.field) ?? 0) > 1,
      })),
    ]),
  );
}

/**
 * The object number of the field a widget is a kid of; null when the widget
 * is its own field. One with no /T but a /Parent is a kid, as PDFBox reads it.
 */
export function separateField(pdf: RawPdf, widget: string): number | null {
  if (pdf.valueSpan(widget, "T") !== null) return null;
  return pdf.dictRef(widget, "Parent");
}

function readWidget(
  pdf: RawPdf,
  num: number,
  position: number,
  treeRoot: number | null,
): Omit<WidgetAnnotation, "fieldShared"> | null {
  const body = pdf.objectBody(num);
  if (!body || pdf.dictName(body, "Subtype") !== "Widget") return null;
  const area = shownArea(pdf, body);
  if (!area) return null;
  const field = separateField(pdf, body) ?? num;
  const fieldBody = field === num ? body : pdf.objectBody(field);
  const tooltip = fieldBody ? pdf.resolve(fieldBody, "TU") : null;
  return {
    annotation: num,
    position,
    field,
    rect: area,
    fieldType: fieldType(pdf, body),
    tooltip: tooltip === null ? null : decodeTextString(tooltip.trim()),
    holder: holderKey(pdf, body, treeRoot),
  };
}

/** /FT, which a field inherits from its ancestors (ISO 32000-1 12.7.3.1). */
function fieldType(pdf: RawPdf, widget: string): string | null {
  let body: string | null = widget;
  const seen = new Set<number>();
  for (let depth = 0; body && depth < MAX_FIELD_DEPTH; depth++) {
    const type = pdf.dictName(body, "FT");
    if (type !== null) return type;
    const parent = pdf.dictRef(body, "Parent");
    if (parent === null || seen.has(parent)) return null;
    seen.add(parent);
    body = pdf.objectBody(parent);
  }
  return null;
}
