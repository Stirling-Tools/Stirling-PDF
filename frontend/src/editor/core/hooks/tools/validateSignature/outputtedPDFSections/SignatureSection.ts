import type { TFunction } from "i18next";
import {
  PdfiumFont,
  PdfiumPage,
  type PdfiumColor,
} from "@editor/services/pdfiumDocBuilder";
import { SignatureValidationSignature } from "@editor/types/validateSignature";
import {
  drawRow,
  layoutRow,
  type Field,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/FieldRows";
import type { ReportPager } from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";
import { drawStatusBadge } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/StatusBadgeSection";
import { computeSignatureStatus } from "@editor/hooks/tools/validateSignature/utils/signatureStatus";
import {
  colorPalette,
  statusTextColor,
} from "@editor/services/reportPdf/reportPalette";
import { formatDateTime } from "@editor/services/reportPdf/reportLanguage";
import { wrapText } from "@editor/services/reportPdf/reportText";
import { statusKindToPdfColor } from "@editor/hooks/tools/validateSignature/utils/pdfPalette";
import {
  certificationStateText,
  certificationText,
  longTermSummaryText,
} from "@editor/hooks/tools/validateSignature/utils/longTermValidation";

interface SignatureSectionOptions {
  pager: ReportPager;
  signature: SignatureValidationSignature;
  index: number;
  marginX: number;
  contentWidth: number;
  columnGap: number;
  font: PdfiumFont;
  fontBold: PdfiumFont;
  t: TFunction<"translation">;
  language: string;
}

/** A measured piece of the section that is never split across pages. */
interface Block {
  height: number;
  draw: (page: PdfiumPage, top: number) => void;
}

const HEADING_SIZE = 13;
const HEADING_HEIGHT = 24;
const NOTE_FONT_SIZE = 8.5;
const NOTE_LINE_HEIGHT = NOTE_FONT_SIZE * 1.35;
const LABEL_WIDTH = 86;
const CERT_HEADING_HEIGHT = 24;
const SECTION_GAP = 14;
/** Blocks kept together on each side when a signature has to be split. */
const MIN_BLOCKS_PER_SIDE = 3;

/** A signature measured for the report, not yet drawn. */
export interface SignatureLayout {
  blocks: Block[];
  certificateHeadingIndex: number;
  height: number;
}

/** Measures one signature: its heading, why it has its status, its fields and its certificate. */
export const layoutSignature = ({
  pager,
  signature,
  index,
  marginX,
  contentWidth,
  columnGap,
  font,
  fontBold,
  t,
  language,
}: SignatureSectionOptions): SignatureLayout => {
  const formatDate = (value: string | null | undefined) =>
    formatDateTime(value, language);
  const status = computeSignatureStatus(signature, t);
  const blocks: Block[] = [];

  const addRow = (...fields: Field[]) => {
    const row = layoutRow(
      fields,
      font,
      marginX,
      contentWidth,
      LABEL_WIDTH,
      columnGap,
      pager.maxBlockHeight - HEADING_HEIGHT - CERT_HEADING_HEIGHT,
    );
    blocks.push({
      height: row.height,
      draw: (page, top) => {
        page.drawLine({
          start: { x: marginX, y: top },
          end: { x: marginX + contentWidth, y: top },
          thickness: 0.5,
          color: colorPalette.boxBorder,
        });
        drawRow(page, font, row, top);
      },
    });
  };
  const addNote = (text: string, color: PdfiumColor) => {
    for (const line of wrapText(
      `• ${text}`,
      font,
      NOTE_FONT_SIZE,
      contentWidth,
    )) {
      blocks.push({
        height: NOTE_LINE_HEIGHT,
        draw: (page, top) =>
          page.drawText(line, {
            x: marginX,
            y: top - NOTE_FONT_SIZE,
            size: NOTE_FONT_SIZE,
            font,
            color,
          }),
      });
    }
  };

  const heading = `${t("validateSignature.signature._value", "Signature")} ${index + 1}`;
  blocks.push({
    height: HEADING_HEIGHT,
    draw: (page, top) => {
      page.drawText(heading, {
        x: marginX,
        y: top - HEADING_SIZE,
        size: HEADING_SIZE,
        font: fontBold,
        color: colorPalette.textPrimary,
      });
      drawStatusBadge({
        page,
        fontBold,
        text: status.label,
        x: marginX + fontBold.widthOfTextAtSize(heading, HEADING_SIZE) + 12,
        y: top,
        color: statusKindToPdfColor(status.kind),
      });
    },
  });

  // Why the badge says what it does, as the on-screen badge's details list does.
  for (const detail of status.details) {
    if (detail !== signature.errorMessage) {
      addNote(detail, colorPalette.textMuted);
    }
  }
  if (signature.errorMessage) {
    addNote(signature.errorMessage, statusTextColor.danger);
  }
  if (blocks.length > 1) blocks[blocks.length - 1].height += 4;

  addRow({
    label: t("validateSignature.signer", "Signer"),
    value: signature.signerName || "-",
  });
  addRow({
    label: t("validateSignature.time.label", "Signed at"),
    value: formatDate(signature.timestampTime || signature.signatureDate),
    note: signature.timestampTime
      ? `${t("validateSignature.time.trusted", "Trusted timestamp from")} ${signature.timestampAuthority || "-"}`
      : t(
          "validateSignature.time.claimed",
          "Signer's own clock, not a trusted timestamp",
        ),
  });
  addRow({
    label: t("validateSignature.longTerm.summaryLabel", "Long-term"),
    value: longTermSummaryText(signature, t),
  });
  if (signature.certifying) {
    addRow({
      label: t(
        "validateSignature.longTerm.certificationLabel",
        "Certification",
      ),
      value: certificationText(signature, t),
      note: certificationStateText(signature, t) || undefined,
      noteColor:
        signature.certificationViolations.length > 0
          ? statusTextColor.danger
          : undefined,
    });
  }
  if (signature.reason) {
    addRow({
      label: t("validateSignature.reason", "Reason"),
      value: signature.reason,
    });
  }
  if (signature.location) {
    addRow({
      label: t("validateSignature.location", "Location"),
      value: signature.location,
    });
  }

  const certificateHeadingIndex = blocks.length;
  blocks.push({
    height: CERT_HEADING_HEIGHT,
    draw: (page, top) =>
      page.drawText(
        t("validateSignature.cert.details", "Certificate Details"),
        {
          x: marginX,
          y: top - CERT_HEADING_HEIGHT + 8,
          size: 9.5,
          font: fontBold,
          color: colorPalette.textMuted,
        },
      ),
  });
  addRow({
    label: t("validateSignature.cert.subject", "Subject"),
    value: signature.subjectDN || "-",
  });
  addRow({
    label: t("validateSignature.cert.issuer", "Issuer"),
    value: signature.issuerDN || "-",
  });
  addRow(
    {
      label: t("validateSignature.cert.validFrom", "Valid From"),
      value: formatDate(signature.validFrom),
    },
    {
      label: t("validateSignature.cert.validUntil", "Valid Until"),
      value: formatDate(signature.validUntil),
    },
  );
  addRow(
    {
      label: t("validateSignature.cert.algorithm", "Algorithm"),
      value: signature.signatureAlgorithm || "-",
    },
    {
      label: t("validateSignature.cert.keySize", "Key Size"),
      value: signature.keySize
        ? `${signature.keySize} ${t("validateSignature.cert.bits", "bits")}`
        : "-",
    },
  );
  addRow(
    {
      label: t("validateSignature.cert.serialNumber", "Serial Number"),
      value: signature.serialNumber || "-",
    },
    {
      label: t("validateSignature.cert.version", "Version"),
      value: signature.version || "-",
    },
  );
  addRow(
    {
      label: t("validateSignature.cert.keyUsage", "Key Usage"),
      value: signature.keyUsages?.join(", ") || "-",
    },
    {
      label: t("validateSignature.cert.selfSigned", "Self-Signed"),
      value: signature.selfSigned ? t("yes", "Yes") : t("no", "No"),
    },
  );

  return {
    blocks,
    certificateHeadingIndex,
    height: blocks.reduce((sum, block) => sum + block.height, 0),
  };
};

/**
 * Draws a signature from `pager.cursorY` down. One that fits on a page is never split: it moves to
 * the next page whole, so no page is left holding a few stray rows. A longer one is broken with
 * several rows kept on each side.
 */
export const drawSignature = (
  pager: ReportPager,
  { blocks, certificateHeadingIndex, height }: SignatureLayout,
): void => {
  if (height <= pager.maxBlockHeight) pager.ensureSpace(height);

  let next = 0;
  while (next < blocks.length) {
    let count = 0;
    let used = 0;
    const room = pager.cursorY - pager.bottomY;
    while (
      next + count < blocks.length &&
      used + blocks[next + count].height <= room
    ) {
      used += blocks[next + count].height;
      count += 1;
    }
    if (next + count < blocks.length) {
      const left = blocks.length - (next + count);
      if (left < MIN_BLOCKS_PER_SIDE) count -= MIN_BLOCKS_PER_SIDE - left;
      // The certificate heading moves with the rows it introduces.
      if (next + count === certificateHeadingIndex + 1) count -= 1;
      const freshPage = room >= pager.maxBlockHeight - 1;
      if (count < Math.min(MIN_BLOCKS_PER_SIDE, blocks.length) && !freshPage) {
        count = 0;
      } else {
        count = Math.max(count, 1);
      }
    }
    for (const block of blocks.slice(next, next + count)) {
      block.draw(pager.page, pager.cursorY);
      pager.cursorY -= block.height;
    }
    next += count;
    if (next < blocks.length) pager.newPage();
  }
  pager.cursorY -= SECTION_GAP;
};
