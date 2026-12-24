import type {
  PdfInfoBackendData,
  PdfPermissions,
} from "@editor/types/getPdfInfo";
import {
  accessForProtection,
  type RightsManagedProtection,
} from "@editor/services/rightsManagedPdf";
import { pdfAllows } from "@editor/services/pdfPermissions";
import { PdfPermissionFlag } from "@embedpdf/models";

export const RIGHTS_MANAGED_ALGORITHM = "Microsoft Purview";

export function isRightsManagedReport(encryption: {
  EncryptionAlgorithm?: string | null;
}): boolean {
  return encryption.EncryptionAlgorithm === RIGHTS_MANAGED_ALGORITHM;
}

export function withRightsManagedProtection(
  data: PdfInfoBackendData,
  protection: RightsManagedProtection,
): PdfInfoBackendData {
  const access = accessForProtection(protection);
  const allowed = (flag: PdfPermissionFlag) =>
    pdfAllows(access, flag) ? "Allowed" : "Not Allowed";
  const permissions: PdfPermissions = {
    "Document Assembly": allowed(PdfPermissionFlag.AssembleDocument),
    "Extracting Content": allowed(PdfPermissionFlag.CopyContents),
    "Extracting for accessibility": allowed(
      PdfPermissionFlag.ExtractForAccessibility,
    ),
    "Form Filling": allowed(PdfPermissionFlag.FillForms),
    Modifying: allowed(PdfPermissionFlag.ModifyContents),
    "Modifying annotations": allowed(PdfPermissionFlag.ModifyAnnotations),
    Printing: allowed(PdfPermissionFlag.Print),
  };
  const restricted = Object.entries(permissions)
    .filter(([, value]) => value === "Not Allowed")
    .map(([name]) => name);
  return {
    ...data,
    Encryption: {
      IsEncrypted: true,
      EncryptionAlgorithm: RIGHTS_MANAGED_ALGORITHM,
      SensitivityLabel: protection.label?.name ?? null,
      Owner: protection.owner,
    },
    Permissions: permissions,
    SummaryData: {
      ...data.SummaryData,
      encrypted: true,
      restrictedPermissions: restricted,
      restrictedPermissionsCount: restricted.length,
    },
  };
}
