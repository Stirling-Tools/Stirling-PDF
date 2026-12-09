import {
  PdfiumDocument,
  PdfiumFont,
  PdfiumPage,
} from "@editor/services/pdfiumDocBuilder";
import { loadReportFonts } from "@editor/services/reportPdf/reportFonts";
import { isRightToLeftLanguage } from "@editor/services/reportPdf/reportLanguage";
import type { TFunction } from "i18next";
import { SignatureValidationReportEntry } from "@editor/types/validateSignature";
import { REPORT_PDF_FILENAME } from "@editor/hooks/tools/validateSignature/utils/signatureUtils";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { LETTER_PAGE } from "@editor/services/reportPdf/ReportWriter";
import {
  ReportPager,
  createThumbnailLoader,
} from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";
import { deriveEntryStatus } from "@editor/hooks/tools/validateSignature/utils/reportStatus";
import { drawCenteredMessage } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/CenteredMessageSection";
import { drawSummarySection } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/SummarySection";
import { drawSignatureSection } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/SignatureSection";

const PAGE_WIDTH = LETTER_PAGE.width;
const PAGE_HEIGHT = LETTER_PAGE.height;
const MARGIN_X = 52;
const MARGIN_Y = 22;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const COLUMN_GAP = 18;
/** Lowest y body content reaches; the footer sits at MARGIN_Y / 2. */
const CONTENT_BOTTOM = MARGIN_Y + 14;

const drawDivider = (
  page: PdfiumPage,
  marginX: number,
  contentWidth: number,
  y: number,
) => {
  page.drawLine({
    start: { x: marginX, y },
    end: { x: marginX + contentWidth, y },
    thickness: 1,
    color: colorPalette.boxBorder,
  });
};

const drawEntry = async (
  entry: SignatureValidationReportEntry,
  doc: PdfiumDocument,
  font: PdfiumFont,
  fontBold: PdfiumFont,
  loadThumbnail: ReturnType<typeof createThumbnailLoader>,
  t: TFunction<"translation">,
  language: string,
) => {
  const { text: statusText, color: statusColor } = deriveEntryStatus(entry, t);
  const pager = new ReportPager(
    {
      doc,
      font,
      fontBold,
      marginX: MARGIN_X,
      marginY: MARGIN_Y,
      contentWidth: CONTENT_WIDTH,
      pageWidth: PAGE_WIDTH,
      pageHeight: PAGE_HEIGHT,
      title: entry.fileName,
      t,
    },
    CONTENT_BOTTOM,
  );

  let cursorY = await drawSummarySection({
    page: pager.page,
    cursorY: pager.cursorY,
    entry,
    font,
    fontBold,
    marginX: MARGIN_X,
    contentWidth: CONTENT_WIDTH,
    columnGap: COLUMN_GAP,
    statusText,
    statusColor,
    loadThumbnail,
    t,
    language,
  });

  cursorY -= 12;
  drawDivider(pager.page, MARGIN_X, CONTENT_WIDTH, cursorY);
  cursorY -= 16;

  if (entry.error) {
    drawCenteredMessage({
      page: pager.page,
      font,
      fontBold,
      text: t("validateSignature.status.invalid", "Invalid"),
      description: entry.error,
      marginX: MARGIN_X,
      contentWidth: CONTENT_WIDTH,
      cursorY,
      badgeColor: colorPalette.danger,
    });
    return;
  }

  if (entry.signatures.length === 0) {
    drawCenteredMessage({
      page: pager.page,
      font,
      fontBold,
      text: t("validateSignature.noSignaturesShort", "No signatures"),
      description: t(
        "validateSignature.noSignatures",
        "No digital signatures found in this document",
      ),
      marginX: MARGIN_X,
      contentWidth: CONTENT_WIDTH,
      cursorY,
      badgeColor: colorPalette.neutral,
    });
    return;
  }

  pager.cursorY = cursorY;
  entry.signatures.forEach((signature, index) => {
    if (index > 0) pager.newPage();
    drawSignatureSection({
      pager,
      signature,
      index,
      marginX: MARGIN_X,
      contentWidth: CONTENT_WIDTH,
      columnGap: COLUMN_GAP,
      font,
      fontBold,
      t,
      language,
    });
  });
};

/**
 * The signature report for `entries` as a PDF in `language` (a BCP 47 tag, the one `t` translates
 * to). A right-to-left language lays the pages out mirrored.
 */
export const createReportPdf = async (
  entries: SignatureValidationReportEntry[],
  t: TFunction<"translation">,
  language: string,
): Promise<File> => {
  const fonts = await loadReportFonts(language, JSON.stringify(entries));
  const doc = await PdfiumDocument.create({
    language,
    rightToLeft: isRightToLeftLanguage(language),
  });
  const font = fonts.regular;
  const fontBold = fonts.bold;
  const loadThumbnail = createThumbnailLoader(doc);

  try {
    for (const entry of entries) {
      await drawEntry(entry, doc, font, fontBold, loadThumbnail, t, language);
    }
    const pdfBytes = await doc.save();
    const copy = pdfBytes.slice();
    return new File([copy.buffer], REPORT_PDF_FILENAME, {
      type: "application/pdf",
    });
  } finally {
    doc.close();
  }
};
