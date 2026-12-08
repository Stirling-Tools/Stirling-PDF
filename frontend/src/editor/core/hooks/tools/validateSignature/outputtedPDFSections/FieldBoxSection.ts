import { PdfiumFont, PdfiumPage } from "@editor/services/pdfiumDocBuilder";
import { wrapText } from "@editor/services/reportPdf/reportText";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { upperCase } from "@editor/services/reportPdf/reportLanguage";

interface FieldBoxOptions {
  page: PdfiumPage;
  font: PdfiumFont;
  fontBold: PdfiumFont;
  x: number;
  top: number;
  width: number;
  label: string;
  value: string;
  language: string;
}

export const drawFieldBox = ({
  page,
  font,
  fontBold,
  x,
  top,
  width,
  label,
  value,
  language,
}: FieldBoxOptions): number => {
  const labelFontSize = 8;
  const valueFontSize = 11;
  const valueLineHeight = valueFontSize * 1.25;
  const boxPadding = 6;

  const labelLineHeight = labelFontSize * 1.25;
  const labelLines = wrapText(
    upperCase(label, language),
    fontBold,
    labelFontSize,
    width,
  );
  labelLines.forEach((line, index) => {
    page.drawText(line, {
      x,
      y: top - labelFontSize - index * labelLineHeight,
      size: labelFontSize,
      font: fontBold,
      color: colorPalette.textMuted,
    });
  });
  const labelHeight = labelFontSize + (labelLines.length - 1) * labelLineHeight;

  const boxTop = top - labelHeight - 6;
  const rawValue = value && value.trim().length > 0 ? value : "--";
  const lines = wrapText(rawValue, font, valueFontSize, width - boxPadding * 2);
  const boxHeight =
    Math.max(valueLineHeight, lines.length * valueLineHeight) + boxPadding * 2;

  page.drawRectangle({
    x,
    y: boxTop - boxHeight,
    width,
    height: boxHeight,
    color: colorPalette.boxBackground,
    borderColor: colorPalette.boxBorder,
  });

  let textY = boxTop - boxPadding - valueFontSize;
  lines.forEach((line) => {
    const lineWidth = font.widthOfTextAtSize(line, valueFontSize);
    const available = width - boxPadding * 2;
    const centeredX = x + boxPadding + Math.max(0, (available - lineWidth) / 2);

    page.drawText(line, {
      x: centeredX,
      y: textY,
      size: valueFontSize,
      font,
      color: colorPalette.textPrimary,
    });
    textY -= valueLineHeight;
  });

  return labelHeight + 6 + boxHeight + 6;
};
