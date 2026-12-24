import { PdfiumFont, PdfiumPage, rgb } from "@editor/services/pdfiumDocBuilder";

interface StatusBadgeOptions {
  page: PdfiumPage;
  fontBold: PdfiumFont;
  text: string;
  x: number;
  y: number;
  color: ReturnType<typeof rgb>;
}

export const drawStatusBadge = ({
  page,
  fontBold,
  text,
  x,
  y,
  color,
}: StatusBadgeOptions): number => {
  const paddingX = 8;
  const paddingY = 4;
  const fontSize = 8.5;
  const textWidth = fontBold.widthOfTextAtSize(text, fontSize);
  const width = textWidth + paddingX * 2;
  const height = fontSize + paddingY * 2;

  page.drawRectangle({
    x,
    y: y - height,
    width,
    height,
    color,
  });

  page.drawText(text, {
    x: x + paddingX,
    y: y - paddingY - fontSize + 1.5,
    size: fontSize,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  return width;
};
