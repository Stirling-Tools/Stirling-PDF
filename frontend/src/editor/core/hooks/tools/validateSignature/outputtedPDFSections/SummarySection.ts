import type { TFunction } from "i18next";
import { PdfiumFont, PdfiumImage } from "@editor/services/pdfiumDocBuilder";
import { SignatureValidationReportEntry } from "@editor/types/validateSignature";
import {
  drawThumbnailImage,
  drawThumbnailPlaceholder,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/ThumbnailSection";
import type { ReportPager } from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { formatFileSize } from "@editor/hooks/tools/validateSignature/utils/pdfText";
import { wrapText } from "@editor/services/reportPdf/reportText";

interface DrawSummarySectionOptions {
  pager: ReportPager;
  entry: SignatureValidationReportEntry;
  font: PdfiumFont;
  fontBold: PdfiumFont;
  marginX: number;
  contentWidth: number;
  loadThumbnail: (url: string) => Promise<{ image: PdfiumImage } | null>;
  t: TFunction<"translation">;
}

const THUMBNAIL_WIDTH = 54;
const THUMBNAIL_HEIGHT = 70;
const TITLE_SIZE = 15;
const META_SIZE = 9.5;
const META_LINE_HEIGHT = META_SIZE * 1.4;

export const SUMMARY_HEIGHT = THUMBNAIL_HEIGHT + 14;

/** Draws the file's thumbnail, name and facts, and moves the cursor below them. */
export const drawSummarySection = async ({
  pager,
  entry,
  font,
  fontBold,
  marginX,
  contentWidth,
  loadThumbnail,
  t,
}: DrawSummarySectionOptions): Promise<void> => {
  const { page } = pager;
  const top = pager.cursorY;
  const textX = marginX + THUMBNAIL_WIDTH + 16;
  const textWidth = contentWidth - THUMBNAIL_WIDTH - 16;

  const thumbnail = entry.thumbnailUrl
    ? await loadThumbnail(entry.thumbnailUrl)
    : null;
  const box = [marginX, top, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT] as const;
  if (thumbnail?.image) {
    page.drawRectangle({
      x: marginX,
      y: top - THUMBNAIL_HEIGHT,
      width: THUMBNAIL_WIDTH,
      height: THUMBNAIL_HEIGHT,
      color: colorPalette.boxBackground,
      borderColor: colorPalette.boxBorder,
      borderWidth: 1,
    });
    drawThumbnailImage(page, thumbnail.image, ...box);
  } else {
    drawThumbnailPlaceholder(page, fontBold, ...box);
  }

  let y = top;
  for (const line of wrapText(
    entry.fileName,
    fontBold,
    TITLE_SIZE,
    textWidth,
  ).slice(0, 2)) {
    page.drawText(line, {
      x: textX,
      y: y - TITLE_SIZE,
      size: TITLE_SIZE,
      font: fontBold,
      color: colorPalette.textPrimary,
    });
    y -= TITLE_SIZE * 1.25;
  }
  y -= 4;

  const facts = [
    formatFileSize(entry.fileSize),
    entry.createdAtLabel &&
      `${t("validateSignature.report.fields.created", "Created")} ${entry.createdAtLabel}`,
  ].filter((fact) => fact && fact !== "--");
  const outcome = entry.error
    ? { text: entry.error, color: colorPalette.danger }
    : {
        text:
          entry.signatures.length === 0
            ? t(
                "validateSignature.noSignatures",
                "No digital signatures found in this document",
              )
            : t(
                "validateSignature.report.signatureCountLabel",
                "{{count}} signatures",
                { count: entry.signatures.length },
              ),
        color: colorPalette.textPrimary,
      };
  for (const { text, color } of [
    { text: facts.join(" · "), color: colorPalette.textMuted },
    outcome,
  ]) {
    const [line] = wrapText(text, font, META_SIZE, textWidth);
    if (!line) continue;
    page.drawText(line, {
      x: textX,
      y: y - META_SIZE,
      size: META_SIZE,
      font,
      color,
    });
    y -= META_LINE_HEIGHT;
  }

  pager.cursorY = top - SUMMARY_HEIGHT;
};
