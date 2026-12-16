import type { TFunction } from "i18next";
import {
  PdfiumFont,
  PdfiumImage,
  PdfiumPage,
} from "@editor/services/pdfiumDocBuilder";
import { SignatureValidationReportEntry } from "@editor/types/validateSignature";
import { drawFieldBox } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/FieldBoxSection";
import {
  drawThumbnailImage,
  drawThumbnailPlaceholder,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/ThumbnailSection";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { formatFileSize } from "@editor/hooks/tools/validateSignature/utils/pdfText";
import { formatDateTime } from "@editor/services/reportPdf/reportLanguage";
import { wrapText } from "@editor/services/reportPdf/reportText";

interface DrawSummarySectionOptions {
  page: PdfiumPage;
  cursorY: number;
  entry: SignatureValidationReportEntry;
  font: PdfiumFont;
  fontBold: PdfiumFont;
  marginX: number;
  contentWidth: number;
  columnGap: number;
  statusText: string;
  statusColor: (typeof colorPalette)["success"];
  loadThumbnail: (url: string) => Promise<{ image: PdfiumImage } | null>;
  t: TFunction<"translation">;
  language: string;
}

export const drawSummarySection = async ({
  page,
  cursorY,
  entry,
  font,
  fontBold,
  marginX,
  contentWidth,
  columnGap,
  loadThumbnail,
  t,
  language,
}: DrawSummarySectionOptions): Promise<number> => {
  const thumbnailWidth = 140;
  const thumbnailHeight = 180;
  const summaryX = marginX + thumbnailWidth + 24;
  const summaryWidth = contentWidth - (thumbnailWidth + 24);
  const summaryColumnWidth = (summaryWidth - columnGap) / 2;
  const rowSpacing = 8;
  const summaryTop = cursorY;
  const titleFontSize = 22;
  const subtitleFontSize = 11;

  const latestSignatureTimestamp = entry.signatures
    .map((sig) => (sig.signatureDate ? Date.parse(sig.signatureDate) : NaN))
    .filter((value) => !Number.isNaN(value));

  const latestSignatureLabel = latestSignatureTimestamp.length
    ? formatDateTime(Math.max(...latestSignatureTimestamp), language)
    : "--";

  const titleLines = wrapText(
    entry.fileName,
    fontBold,
    titleFontSize,
    summaryWidth,
  ).slice(0, 2);
  let titleBaseline = summaryTop - 12;
  for (const line of titleLines) {
    titleBaseline -= titleFontSize;
    page.drawText(line, {
      x: summaryX,
      y: titleBaseline,
      size: titleFontSize,
      font: fontBold,
      color: colorPalette.textPrimary,
    });
    titleBaseline -= titleFontSize * 0.2;
  }

  const subtitle = t(
    "validateSignature.report.shortTitle",
    "Signature Summary",
  );
  const subtitleBaseline = titleBaseline - subtitleFontSize - 6;
  page.drawText(subtitle, {
    x: summaryX,
    y: subtitleBaseline,
    size: subtitleFontSize,
    font,
    color: colorPalette.textMuted,
  });
  let detailBaseline = subtitleBaseline;
  if (entry.summaryGeneratedAt) {
    detailBaseline -= subtitleFontSize + 4;
    page.drawText(
      `${t("validateSignature.report.generatedAt", "Generated")} ${formatDateTime(entry.summaryGeneratedAt, language)}`,
      {
        x: summaryX,
        y: detailBaseline,
        size: subtitleFontSize - 1,
        font,
        color: colorPalette.textMuted,
      },
    );
  }

  const summaryRows: Array<
    Array<{
      label: string;
      value: string;
    }>
  > = [
    [
      {
        label: t("validateSignature.report.fields.fileSize", "File Size"),
        value: formatFileSize(entry.fileSize),
      },
      {
        label: t("validateSignature.report.fields.created", "Created"),
        value: entry.createdAtLabel ?? "--",
      },
    ],
    [
      {
        label: t(
          "validateSignature.report.fields.signatureDate",
          "Signature Date",
        ),
        value: latestSignatureLabel,
      },
      {
        label: t(
          "validateSignature.report.fields.signatureCount",
          "Total Signatures",
        ),
        value: entry.signatures.length.toString(),
      },
    ],
  ];

  let rowTop = detailBaseline - subtitleFontSize - 18;

  summaryRows.forEach((fields, rowIndex) => {
    let rowHeight = 0;

    const singleColumn = fields.length === 1;
    fields.forEach((field, index) => {
      const fieldWidth = singleColumn ? summaryWidth : summaryColumnWidth;
      const x = singleColumn
        ? summaryX
        : summaryX + index * (summaryColumnWidth + columnGap);
      const fieldHeight = drawFieldBox({
        page,
        font,
        fontBold,
        x,
        top: rowTop,
        width: fieldWidth,
        label: field.label,
        value: field.value,
        language,
      });
      rowHeight = Math.max(rowHeight, fieldHeight);
    });

    rowTop -= rowHeight;
    if (rowIndex < summaryRows.length - 1) {
      rowTop -= rowSpacing;
    }
  });

  const rightContentHeight = summaryTop - rowTop;

  const thumbX = marginX;
  const thumbTop = summaryTop;

  if (entry.thumbnailUrl) {
    const thumbnail = await loadThumbnail(entry.thumbnailUrl);
    if (thumbnail?.image) {
      page.drawRectangle({
        x: thumbX,
        y: thumbTop - thumbnailHeight,
        width: thumbnailWidth,
        height: thumbnailHeight,
        color: colorPalette.boxBackground,
        borderColor: colorPalette.boxBorder,
        borderWidth: 1,
      });
      drawThumbnailImage(
        page,
        thumbnail.image,
        thumbX,
        thumbTop,
        thumbnailWidth,
        thumbnailHeight,
      );
    } else {
      drawThumbnailPlaceholder(
        page,
        fontBold,
        thumbX,
        thumbTop,
        thumbnailWidth,
        thumbnailHeight,
      );
    }
  } else {
    drawThumbnailPlaceholder(
      page,
      fontBold,
      thumbX,
      thumbTop,
      thumbnailWidth,
      thumbnailHeight,
    );
  }

  const summarySectionHeight = Math.max(thumbnailHeight, rightContentHeight);

  return summaryTop - summarySectionHeight - 32;
};
