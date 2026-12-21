import type { TFunction } from "i18next";
import { PdfiumFont } from "@editor/services/pdfiumDocBuilder";
import { SignatureValidationSignature } from "@editor/types/validateSignature";
import {
  drawFieldBoxLayout,
  layoutFieldBox,
  type FieldBoxContent,
  type FieldBoxLayout,
} from "@editor/hooks/tools/validateSignature/outputtedPDFSections/FieldBoxSection";
import type { ReportPager } from "@editor/hooks/tools/validateSignature/utils/pdfPageHelpers";
import { drawStatusBadge } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/StatusBadgeSection";
import { computeSignatureStatus } from "@editor/hooks/tools/validateSignature/utils/signatureStatus";
import {
  colorPalette,
  statusTextColor,
} from "@editor/services/reportPdf/reportPalette";
import {
  formatDateTime,
  upperCase,
} from "@editor/services/reportPdf/reportLanguage";
import { wrapText } from "@editor/services/reportPdf/reportText";
import { statusKindToPdfColor } from "@editor/hooks/tools/validateSignature/utils/pdfPalette";
import {
  certificationStateText,
  certificationText,
  offlineEvidenceText,
  padesLevelText,
} from "@editor/hooks/tools/validateSignature/utils/longTermValidation";

interface DrawSignatureSectionOptions {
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

interface FieldRow {
  left: FieldBoxLayout;
  right?: FieldBoxLayout;
  height: number;
}

interface Field {
  label: string;
  value: string;
}

const HEADING_HEIGHT = 20;
const NOTE_FONT_SIZE = 9.5;
const NOTE_LINE_HEIGHT = NOTE_FONT_SIZE * 1.35;
const ROW_GAP = 8;
const CERT_HEADING_HEIGHT = 6 + 20 + 16;

/**
 * Lays `fields` out two to a row, each row at most `maxHeight` tall. The first row also shares a
 * page with the heading kept above it, so it is held to `firstRowMaxHeight`.
 */
const layoutRows = (
  fields: Field[],
  content: Omit<FieldBoxContent, "label" | "value" | "width">,
  columnWidth: number,
  maxHeight: number,
  firstRowMaxHeight: number,
): FieldRow[] => {
  const rows: FieldRow[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const limit = i === 0 ? firstRowMaxHeight : maxHeight;
    const layout = (field: Field) =>
      layoutFieldBox({ ...content, ...field, width: columnWidth }, limit);
    const left = layout(fields[i]);
    const right = i + 1 < fields.length ? layout(fields[i + 1]) : undefined;
    rows.push({
      left,
      right,
      height: Math.max(left.height, right?.height ?? 0),
    });
  }
  return rows;
};

/**
 * Draws one signature from `pager.cursorY` down, moving to a continuation page before any note
 * line or row of boxes that would cross `pager.bottomY`. Leaves the cursor below the section.
 */
export const drawSignatureSection = ({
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
}: DrawSignatureSectionOptions): void => {
  const columnWidth = (contentWidth - columnGap) / 2;
  const formatDate = (value: string | null | undefined) =>
    formatDateTime(value, language);
  const boxContent = { font, fontBold, language };
  const rowMaxHeight = pager.maxBlockHeight - ROW_GAP;

  const drawRows = (rows: FieldRow[]) => {
    for (const row of rows) {
      pager.ensureSpace(row.height + ROW_GAP);
      drawFieldBoxLayout(pager.page, marginX, pager.cursorY, row.left);
      if (row.right) {
        drawFieldBoxLayout(
          pager.page,
          marginX + columnWidth + columnGap,
          pager.cursorY,
          row.right,
        );
      }
      pager.cursorY -= row.height + ROW_GAP;
    }
  };

  const status = computeSignatureStatus(signature, t);
  const statusColor = statusKindToPdfColor(status.kind);

  // Why the badge says what it does, as the on-screen badge's details list does.
  const notes = [
    ...status.details
      .filter((detail) => detail !== signature.errorMessage)
      .map((detail) => ({ text: detail, color: colorPalette.textMuted })),
    ...(signature.errorMessage
      ? [{ text: signature.errorMessage, color: statusTextColor.danger }]
      : []),
  ];
  const noteLines = notes.flatMap((note) =>
    wrapText(`• ${note.text}`, font, NOTE_FONT_SIZE, contentWidth).map(
      (line) => ({ line, color: note.color }),
    ),
  );

  const signatureFields = [
    {
      label: t("validateSignature.signer", "Signer"),
      value: signature.signerName || "-",
    },
    {
      label: t("validateSignature.time.label", "Signed at"),
      value: signature.timestampTime
        ? `${formatDate(signature.timestampTime)} (${t("validateSignature.time.trusted", "Trusted timestamp from")} ${signature.timestampAuthority || "-"})`
        : `${formatDate(signature.signatureDate)} (${t("validateSignature.time.claimed", "Signer's own clock, not a trusted timestamp")})`,
    },
    {
      label: t("validateSignature.reason", "Reason"),
      value: signature.reason || "-",
    },
    {
      label: t("validateSignature.location", "Location"),
      value: signature.location || "-",
    },
    {
      label: t("validateSignature.longTerm.levelLabel", "PAdES level"),
      value: padesLevelText(signature, t),
    },
    {
      label: t("validateSignature.longTerm.offlineLabel", "Offline validation"),
      value: offlineEvidenceText(signature, t),
    },
    {
      label: t(
        "validateSignature.longTerm.certificationLabel",
        "Certification",
      ),
      value: [
        certificationText(signature, t),
        certificationStateText(signature, t),
      ]
        .filter(Boolean)
        .join(". "),
    },
  ];

  const certificateFields = [
    {
      label: t("validateSignature.cert.issuer", "Issuer"),
      value: signature.issuerDN || "-",
    },
    {
      label: t("validateSignature.cert.subject", "Subject"),
      value: signature.subjectDN || "-",
    },
    {
      label: t("validateSignature.cert.serialNumber", "Serial Number"),
      value: signature.serialNumber || "-",
    },
    {
      label: t("validateSignature.cert.algorithm", "Algorithm"),
      value: signature.signatureAlgorithm || "-",
    },
    {
      label: t("validateSignature.cert.validFrom", "Valid From"),
      value: formatDate(signature.validFrom),
    },
    {
      label: t("validateSignature.cert.validUntil", "Valid Until"),
      value: formatDate(signature.validUntil),
    },
    {
      label: t("validateSignature.cert.keySize", "Key Size"),
      value:
        signature.keySize != null
          ? `${signature.keySize} ${t("validateSignature.cert.bits", "bits")}`
          : "--",
    },
    {
      label: t("validateSignature.cert.version", "Version"),
      value: signature.version || "-",
    },
    {
      label: t("validateSignature.cert.keyUsage", "Key Usage"),
      value:
        signature.keyUsages && signature.keyUsages.length > 0
          ? signature.keyUsages.join(", ")
          : "--",
    },
    {
      label: t("validateSignature.cert.selfSigned", "Self-Signed"),
      value: signature.selfSigned ? t("yes", "Yes") : t("no", "No"),
    },
  ];

  const signatureRows = layoutRows(
    signatureFields,
    boxContent,
    columnWidth,
    rowMaxHeight,
    noteLines.length > 0 ? rowMaxHeight : rowMaxHeight - HEADING_HEIGHT,
  );
  const certificateRows = layoutRows(
    certificateFields,
    boxContent,
    columnWidth,
    rowMaxHeight,
    rowMaxHeight - CERT_HEADING_HEIGHT,
  );

  // Keep the heading with the first block below it.
  pager.ensureSpace(
    HEADING_HEIGHT +
      (noteLines.length > 0
        ? 2 + NOTE_LINE_HEIGHT
        : signatureRows[0].height + ROW_GAP),
  );
  const heading = `${t("validateSignature.signature._value", "Signature")} ${index + 1}`;
  pager.page.drawText(heading, {
    x: marginX,
    y: pager.cursorY,
    size: 14,
    font: fontBold,
    color: colorPalette.textPrimary,
  });
  drawStatusBadge({
    page: pager.page,
    fontBold,
    text: status.label,
    x: marginX + fontBold.widthOfTextAtSize(heading, 14) + 16,
    y: pager.cursorY + 14,
    color: statusColor,
  });
  pager.cursorY -= HEADING_HEIGHT;

  if (noteLines.length > 0) {
    pager.cursorY -= 2;
    for (const { line, color } of noteLines) {
      pager.ensureSpace(NOTE_LINE_HEIGHT);
      pager.page.drawText(line, {
        x: marginX,
        y: pager.cursorY - NOTE_FONT_SIZE,
        size: NOTE_FONT_SIZE,
        font,
        color,
      });
      pager.cursorY -= NOTE_LINE_HEIGHT;
    }
    pager.cursorY -= 8;
  }

  drawRows(signatureRows);

  pager.ensureSpace(CERT_HEADING_HEIGHT + certificateRows[0].height + ROW_GAP);
  pager.cursorY -= 6;
  pager.page.drawLine({
    start: { x: marginX, y: pager.cursorY },
    end: { x: marginX + contentWidth, y: pager.cursorY },
    thickness: 1,
    color: colorPalette.boxBorder,
  });
  pager.cursorY -= 20;
  pager.page.drawText(
    upperCase(
      t("validateSignature.cert.details", "Certificate Details"),
      language,
    ),
    {
      x: marginX,
      y: pager.cursorY,
      size: 9,
      font: fontBold,
      color: colorPalette.textMuted,
    },
  );
  pager.cursorY -= 16;

  drawRows(certificateRows);
  pager.cursorY -= 12;
};
