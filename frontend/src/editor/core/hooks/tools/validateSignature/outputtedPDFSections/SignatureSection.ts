import type { TFunction } from "i18next";
import { PdfiumFont, PdfiumPage } from "@editor/services/pdfiumDocBuilder";
import { SignatureValidationSignature } from "@editor/types/validateSignature";
import { drawFieldBox } from "@editor/hooks/tools/validateSignature/outputtedPDFSections/FieldBoxSection";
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

interface DrawSignatureSectionOptions {
  page: PdfiumPage;
  cursorY: number;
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

export const drawSignatureSection = ({
  page,
  cursorY,
  signature,
  index,
  marginX,
  contentWidth,
  columnGap,
  font,
  fontBold,
  t,
  language,
}: DrawSignatureSectionOptions): number => {
  const columnWidth = (contentWidth - columnGap) / 2;
  const formatDate = (value: string | null | undefined) =>
    formatDateTime(value, language);

  const heading = `${t("validateSignature.signature._value", "Signature")} ${index + 1}`;
  page.drawText(heading, {
    x: marginX,
    y: cursorY,
    size: 14,
    font: fontBold,
    color: colorPalette.textPrimary,
  });

  const status = computeSignatureStatus(signature, t);
  const statusColor = statusKindToPdfColor(status.kind);

  const headingWidth = fontBold.widthOfTextAtSize(heading, 14);
  drawStatusBadge({
    page,
    fontBold,
    text: status.label,
    x: marginX + headingWidth + 16,
    y: cursorY + 14,
    color: statusColor,
  });

  let nextY = cursorY - 20;

  // Why the badge says what it does, as the on-screen badge's details list does.
  const notes = [
    ...status.details
      .filter((detail) => detail !== signature.errorMessage)
      .map((detail) => ({ text: detail, color: colorPalette.textMuted })),
    ...(signature.errorMessage
      ? [{ text: signature.errorMessage, color: statusTextColor.danger }]
      : []),
  ];
  if (notes.length > 0) {
    nextY -= 2;
    for (const note of notes) {
      for (const line of wrapText(`• ${note.text}`, font, 9.5, contentWidth)) {
        page.drawText(line, {
          x: marginX,
          y: nextY - 9.5,
          size: 9.5,
          font,
          color: note.color,
        });
        nextY -= 9.5 * 1.35;
      }
    }
    nextY -= 8;
  }

  const signatureFields = [
    {
      label: t("validateSignature.signer", "Signer"),
      value: signature.signerName || "-",
    },
    {
      label: t("validateSignature.date", "Date"),
      value: formatDate(signature.signatureDate),
    },
    {
      label: t("validateSignature.reason", "Reason"),
      value: signature.reason || "-",
    },
    {
      label: t("validateSignature.location", "Location"),
      value: signature.location || "-",
    },
  ];

  for (let i = 0; i < signatureFields.length; i += 2) {
    const leftField = signatureFields[i];
    const rightField = signatureFields[i + 1];

    const leftHeight = drawFieldBox({
      page,
      font,
      fontBold,
      x: marginX,
      top: nextY,
      width: columnWidth,
      label: leftField.label,
      value: leftField.value,
      language,
    });

    let rowHeight = leftHeight;
    if (rightField) {
      const rightHeight = drawFieldBox({
        page,
        font,
        fontBold,
        x: marginX + columnWidth + columnGap,
        top: nextY,
        width: columnWidth,
        label: rightField.label,
        value: rightField.value,
        language,
      });
      rowHeight = Math.max(leftHeight, rightHeight);
    }

    nextY -= rowHeight + 8;
  }

  nextY -= 6;
  page.drawLine({
    start: { x: marginX, y: nextY },
    end: { x: marginX + contentWidth, y: nextY },
    thickness: 1,
    color: colorPalette.boxBorder,
  });
  nextY -= 20;

  page.drawText(
    upperCase(
      t("validateSignature.cert.details", "Certificate Details"),
      language,
    ),
    {
      x: marginX,
      y: nextY,
      size: 9,
      font: fontBold,
      color: colorPalette.textMuted,
    },
  );
  nextY -= 16;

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

  for (let i = 0; i < certificateFields.length; i += 2) {
    const leftField = certificateFields[i];
    const rightField = certificateFields[i + 1];

    const leftHeight = drawFieldBox({
      page,
      font,
      fontBold,
      x: marginX,
      top: nextY,
      width: columnWidth,
      label: leftField.label,
      value: leftField.value,
      language,
    });

    let rowHeight = leftHeight;
    if (rightField) {
      const rightHeight = drawFieldBox({
        page,
        font,
        fontBold,
        x: marginX + columnWidth + columnGap,
        top: nextY,
        width: columnWidth,
        label: rightField.label,
        value: rightField.value,
        language,
      });
      rowHeight = Math.max(leftHeight, rightHeight);
    }

    nextY -= rowHeight + 8;
  }

  return nextY - 12;
};
