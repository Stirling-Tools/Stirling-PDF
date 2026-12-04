import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type {
  AnnotationBox,
  AnnotationKind,
} from "@editor/tools/pdfTextEditor/model/AnnotationBox";
import type { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import "@editor/tools/pdfTextEditor/components/AnnotationOutline.css";

interface AnnotationOutlineProps {
  annotation: AnnotationBox;
  pageHeight: number;
  transform: DisplayTransform;
  scale: number;
  selected?: boolean;
  /** Makes the outline selectable by click. */
  onSelect?: () => void;
}

// FreeText/widget/stamp text is painted by FPDF_ANNOT but lives outside the
// page-object tree the editor walks, so it is visible and not editable. Outline
// it and say so rather than leaving the user to wonder why clicking does
// nothing. The review outlines every other comment too, so it can be tagged.
export function AnnotationOutline({
  annotation,
  pageHeight,
  transform,
  scale,
  selected = false,
  onSelect,
}: AnnotationOutlineProps) {
  const { t } = useTranslation();
  const { rect, kind } = annotation;

  // Raw-PDF AABB -> display-PDF space -> CSS px. All FOUR corners go through
  // the transform: on a /Rotate page two corners give the wrong box.
  const corners = [
    transform.apply(rect.x, rect.y),
    transform.apply(rect.x + rect.width, rect.y),
    transform.apply(rect.x, rect.y + rect.height),
    transform.apply(rect.x + rect.width, rect.y + rect.height),
  ];
  const minX = Math.min(...corners.map((c) => c.x));
  const maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y));
  const maxY = Math.max(...corners.map((c) => c.y));
  const left = minX * scale;
  const top = (pageHeight - maxY) * scale;
  const width = (maxX - minX) * scale;
  const height = (maxY - minY) * scale;
  if (!(width > 1 && height > 1)) return null;

  const label = outlineLabel(t, kind);

  return (
    <div
      className={[
        "pdf-editor-annotation-outline",
        onSelect && "pdf-editor-annotation-outline--selectable",
        selected && "pdf-editor-annotation-outline--selected",
      ]
        .filter(Boolean)
        .join(" ")}
      data-testid={`pdf-editor-annot-${annotation.id}`}
      data-annot-kind={kind}
      data-selected={selected ? "true" : undefined}
      title={label}
      aria-label={label}
      style={{
        position: "absolute",
        left,
        top,
        width,
        height,
        // Hoverable so the tooltip explains itself. PageView draws these
        // BEFORE the text runs, so a run overlapping this box still wins the
        // click and stays editable.
        pointerEvents: "auto",
      }}
      onPointerDown={
        onSelect &&
        ((e) => {
          // Ctrl/Cmd+Shift+drag is the marquee gesture - let it reach the stage.
          if ((e.ctrlKey || e.metaKey) && e.shiftKey) return;
          // Otherwise the stage's "press on empty space clears" handler would
          // drop the selection this press makes.
          e.stopPropagation();
          onSelect();
        })
      }
      onClick={onSelect && ((e) => e.stopPropagation())}
    />
  );
}

function outlineLabel(t: TFunction, kind: AnnotationKind): string {
  switch (kind) {
    case "widget":
      return t(
        "pdfTextEditor.annotations.widget",
        "Form field - not page text, so it can't be edited here",
      );
    case "freetext":
      return t(
        "pdfTextEditor.annotations.freetext",
        "Annotation text - not page text, so it can't be edited here",
      );
    case "stamp":
      return t(
        "pdfTextEditor.annotations.stamp",
        "Stamp annotation - not page text, so it can't be edited here",
      );
    case "comment":
      return t("pdfTextEditor.annotations.comment", "Comment");
  }
}
