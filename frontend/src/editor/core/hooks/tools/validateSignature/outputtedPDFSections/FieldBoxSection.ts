import { PdfiumFont, PdfiumPage } from "@editor/services/pdfiumDocBuilder";
import { wrapText } from "@editor/services/reportPdf/reportText";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { upperCase } from "@editor/services/reportPdf/reportLanguage";

export interface FieldBoxContent {
  font: PdfiumFont;
  fontBold: PdfiumFont;
  width: number;
  label: string;
  value: string;
  language: string;
}

interface FieldBoxOptions extends FieldBoxContent {
  page: PdfiumPage;
  x: number;
  top: number;
}

/** A labelled value box, measured but not yet drawn. */
export interface FieldBoxLayout {
  content: FieldBoxContent;
  labelLines: string[];
  valueLines: string[];
  /** Label, box and the gap below it, in points. */
  height: number;
}

const LABEL_FONT_SIZE = 8;
const LABEL_LINE_HEIGHT = LABEL_FONT_SIZE * 1.25;
const VALUE_FONT_SIZE = 11;
const VALUE_LINE_HEIGHT = VALUE_FONT_SIZE * 1.25;
const BOX_PADDING = 6;
const LABEL_GAP = 6;
const BOTTOM_GAP = 6;
const ELLIPSIS = "…";

const labelHeightOf = (labelLines: string[]) =>
  LABEL_FONT_SIZE + (labelLines.length - 1) * LABEL_LINE_HEIGHT;

const boxHeightOf = (valueLines: string[]) =>
  Math.max(VALUE_LINE_HEIGHT, valueLines.length * VALUE_LINE_HEIGHT) +
  BOX_PADDING * 2;

/** Cuts `lines` to `maxLines`, ending the last kept line with an ellipsis that fits `width`. */
const truncateLines = (
  lines: string[],
  maxLines: number,
  font: PdfiumFont,
  width: number,
): string[] => {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = Array.from(kept[maxLines - 1]);
  while (
    last.length > 0 &&
    font.widthOfTextAtSize(last.join("") + ELLIPSIS, VALUE_FONT_SIZE) > width
  ) {
    last.pop();
  }
  kept[maxLines - 1] = last.join("") + ELLIPSIS;
  return kept;
};

/**
 * Wraps the label and value to `content.width`. A value that would make the box taller than
 * `maxHeight` is cut short with an ellipsis, so a box always fits on one page.
 */
export const layoutFieldBox = (
  content: FieldBoxContent,
  maxHeight = Infinity,
): FieldBoxLayout => {
  const { font, fontBold, width, label, value, language } = content;
  const labelLines = wrapText(
    upperCase(label, language),
    fontBold,
    LABEL_FONT_SIZE,
    width,
  );
  const rawValue = value && value.trim().length > 0 ? value : "--";
  const valueWidth = width - BOX_PADDING * 2;
  const fixedHeight =
    labelHeightOf(labelLines) + LABEL_GAP + BOX_PADDING * 2 + BOTTOM_GAP;
  const maxLines = Math.max(
    1,
    Math.floor((maxHeight - fixedHeight) / VALUE_LINE_HEIGHT),
  );
  const valueLines = truncateLines(
    wrapText(rawValue, font, VALUE_FONT_SIZE, valueWidth),
    maxLines,
    font,
    valueWidth,
  );
  return {
    content,
    labelLines,
    valueLines,
    height:
      labelHeightOf(labelLines) +
      LABEL_GAP +
      boxHeightOf(valueLines) +
      BOTTOM_GAP,
  };
};

export const drawFieldBoxLayout = (
  page: PdfiumPage,
  x: number,
  top: number,
  { content, labelLines, valueLines }: FieldBoxLayout,
): void => {
  const { font, fontBold, width } = content;
  labelLines.forEach((line, index) => {
    page.drawText(line, {
      x,
      y: top - LABEL_FONT_SIZE - index * LABEL_LINE_HEIGHT,
      size: LABEL_FONT_SIZE,
      font: fontBold,
      color: colorPalette.textMuted,
    });
  });

  const boxTop = top - labelHeightOf(labelLines) - LABEL_GAP;
  const boxHeight = boxHeightOf(valueLines);
  page.drawRectangle({
    x,
    y: boxTop - boxHeight,
    width,
    height: boxHeight,
    color: colorPalette.boxBackground,
    borderColor: colorPalette.boxBorder,
  });

  const available = width - BOX_PADDING * 2;
  let textY = boxTop - BOX_PADDING - VALUE_FONT_SIZE;
  valueLines.forEach((line) => {
    const lineWidth = font.widthOfTextAtSize(line, VALUE_FONT_SIZE);
    page.drawText(line, {
      x: x + BOX_PADDING + Math.max(0, (available - lineWidth) / 2),
      y: textY,
      size: VALUE_FONT_SIZE,
      font,
      color: colorPalette.textPrimary,
    });
    textY -= VALUE_LINE_HEIGHT;
  });
};

/** Draws the box with its top at `top` and returns its height. */
export const drawFieldBox = ({
  page,
  x,
  top,
  ...content
}: FieldBoxOptions): number => {
  const layout = layoutFieldBox(content);
  drawFieldBoxLayout(page, x, top, layout);
  return layout.height;
};
