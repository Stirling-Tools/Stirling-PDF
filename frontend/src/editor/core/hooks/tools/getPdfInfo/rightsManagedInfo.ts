import type {
  PdfInfoBackendData,
  PdfPermissions,
} from "@editor/types/getPdfInfo";
import type { RightsManagedProtection } from "@editor/services/rightsManagedPdf";

export const RIGHTS_MANAGED_ALGORITHM = "Microsoft Purview";

const allowed = (granted: boolean) => (granted ? "Allowed" : "Not Allowed");

export function withRightsManagedProtection(
  data: PdfInfoBackendData,
  protection: RightsManagedProtection,
): PdfInfoBackendData {
  const { print, copy, edit, comment } = protection.permissions;
  const permissions: PdfPermissions = {
    "Document Assembly": allowed(edit),
    "Extracting Content": allowed(copy),
    "Extracting for accessibility": allowed(copy),
    "Form Filling": allowed(edit),
    Modifying: allowed(edit),
    "Modifying annotations": allowed(comment || edit),
    Printing: allowed(print),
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
