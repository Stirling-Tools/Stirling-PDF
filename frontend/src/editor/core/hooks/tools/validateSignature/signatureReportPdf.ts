import { PdfiumDocument, PdfiumFont } from "@editor/services/pdfiumDocBuilder";
import { loadReportFonts } from "@editor/services/reportPdf/reportFonts";
import {
  formatDateTime,
  isRightToLeftLanguage,
} from "@editor/services/reportPdf/reportLanguage";
import type { TFunction } from "i18next";
import { SignatureValidationReportEntry } from "@editor/types/validateSignature";
import { REPORT_PDF_FILENAME } from "@editor/hooks/tools/validateSignature/utils/signatureUtils";
import { colorPalette } from "@editor/services/reportPdf/reportPalette";
import { LETTER_PAGE } from "@editor/services/reportPdf/ReportWriter";
import {
  ReportPager,
  createThumbnailLoader,
} from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";
import {
  drawSummarySection,
  SUMMARY_HEIGHT,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/SummarySection";
import {
  drawSignature,
  layoutSignature,
  type SignatureLayout,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/SignatureSection";

const PAGE_WIDTH = LETTER_PAGE.width;
const PAGE_HEIGHT = LETTER_PAGE.height;
const MARGIN_X = 52;
const MARGIN_Y = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const COLUMN_GAP = 18;
/** Lowest y body content reaches; the footer sits at MARGIN_Y / 2. */
const CONTENT_BOTTOM = MARGIN_Y + 4;
const FILE_GAP = 26;

const signaturesOf = (entry: SignatureValidationReportEntry) =>
  entry.error ? [] : entry.signatures;

/**
 * What has to fit for a file to start on the current page: its heading with its whole first
 * signature. A file with none brings the last file along when that has none either, so the report
 * does not end on a page with a lone heading.
 */
const openingHeight = (
  layouts: SignatureLayout[],
  following: SignatureValidationReportEntry[],
): number => {
  if (layouts.length > 0) return SUMMARY_HEIGHT + layouts[0].height;
  const endsWithNext =
    following.length === 1 && signaturesOf(following[0]).length === 0;
  return endsWithNext ? SUMMARY_HEIGHT * 2 + FILE_GAP : SUMMARY_HEIGHT;
};

const drawReportTitle = (
  pager: ReportPager,
  generatedAt: number | null | undefined,
  font: PdfiumFont,
  fontBold: PdfiumFont,
  t: TFunction<"translation">,
  language: string,
) => {
  pager.page.drawText(
    t("validateSignature.report.title", "Signature Validation Report"),
    {
      x: MARGIN_X,
      y: pager.cursorY - 13,
      size: 13,
      font: fontBold,
      color: colorPalette.textPrimary,
    },
  );
  if (generatedAt) {
    const generated = `${t("validateSignature.report.generatedAt", "Generated")} ${formatDateTime(generatedAt, language)}`;
    pager.page.drawText(generated, {
      x: MARGIN_X + CONTENT_WIDTH - font.widthOfTextAtSize(generated, 9),
      y: pager.cursorY - 13,
      size: 9,
      font,
      color: colorPalette.textMuted,
    });
  }
  pager.cursorY -= 36;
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
        t,
      },
      CONTENT_BOTTOM,
    );
    drawReportTitle(
      pager,
      entries[0]?.summaryGeneratedAt,
      font,
      fontBold,
      t,
      language,
    );
    for (const [entryIndex, entry] of entries.entries()) {
      const layouts = signaturesOf(entry).map((signature, index) =>
        layoutSignature({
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
        }),
      );
      if (entryIndex > 0) {
        const topOfPage = pager.cursorY;
        pager.ensureSpace(
          FILE_GAP + openingHeight(layouts, entries.slice(entryIndex + 1)),
          false,
        );
        if (pager.cursorY <= topOfPage) {
          const ruleY = pager.cursorY - 6;
          pager.page.drawLine({
            start: { x: MARGIN_X, y: ruleY },
            end: { x: MARGIN_X + CONTENT_WIDTH, y: ruleY },
            thickness: 1.5,
            color: colorPalette.boxBorder,
          });
          pager.cursorY -= FILE_GAP;
        }
      }
      pager.title = entry.fileName;
      await drawSummarySection({
        pager,
        entry,
        font,
        fontBold,
        marginX: MARGIN_X,
        contentWidth: CONTENT_WIDTH,
        loadThumbnail,
        t,
      });
      for (const layout of layouts) drawSignature(pager, layout);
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
