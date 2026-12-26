import {
  signedPdfEditsBlocked,
  type PdfAccess,
} from "@editor/services/pdfAccessService";
import { PdfPermissionFlag } from "@embedpdf/models";

type PermissionAccess = Pick<
  PdfAccess,
  "encrypted" | "ownerAuthenticated" | "permissions"
> &
  Partial<
    Pick<
      PdfAccess,
      "honorOwnerPasswords" | "encryptionRevision" | "rightsManaged"
    >
  >;

/** Grants actions without changing the document's actual authentication role. */
export function hasPdfPermissionOverride(
  access: Partial<PdfAccess> | undefined,
): boolean {
  if (access?.rightsManaged) return false;
  return (
    access?.ownerAuthenticated === true || access?.honorOwnerPasswords === false
  );
}

const PERMISSION_FLAGS = [
  PdfPermissionFlag.Print,
  PdfPermissionFlag.ModifyContents,
  PdfPermissionFlag.CopyContents,
  PdfPermissionFlag.ModifyAnnotations,
  PdfPermissionFlag.FillForms,
  PdfPermissionFlag.ExtractForAccessibility,
  PdfPermissionFlag.AssembleDocument,
  PdfPermissionFlag.PrintHighQuality,
] as const;

export const ALL_PDF_PERMISSIONS = PERMISSION_FLAGS.reduce(
  (bits, flag) => bits | flag,
  0,
);

const permissionBitFor = (
  flag: PdfPermissionFlag,
  encryptionRevision: number | undefined,
): PdfPermissionFlag => {
  if (encryptionRevision === 2) {
    if (flag === PdfPermissionFlag.AssembleDocument)
      return PdfPermissionFlag.ModifyContents;
    if (flag === PdfPermissionFlag.PrintHighQuality)
      return PdfPermissionFlag.Print;
  }
  return flag;
};

/** Effective allow bits, with revision 2's aliases expanded so bitsets can be intersected. */
export function normalisePdfPermissions(
  permissions: number,
  encryptionRevision?: number,
): number {
  let allowed = 0;
  for (const flag of PERMISSION_FLAGS) {
    if ((permissions & permissionBitFor(flag, encryptionRevision)) !== 0)
      allowed |= flag;
  }
  return allowed;
}

/** Applies owner policy and the encryption revision's interpretation of stored permission flags. */
export function pdfAllows(
  access: PermissionAccess | undefined,
  flag: PdfPermissionFlag,
): boolean {
  if (!access) return false;
  return (
    !access.encrypted ||
    hasPdfPermissionOverride(access) ||
    (access.permissions & permissionBitFor(flag, access.encryptionRevision)) !==
      0
  );
}

/** Keeps the outer portfolio's access policy but narrows it to the members' effective permissions. */
export function combinePreviewPdfAccess(
  outer: PdfAccess | undefined,
  members: { permissions: number; encrypted: boolean },
): PdfAccess | undefined {
  if (!outer) return undefined;
  const outerAllowed =
    !outer.encrypted || hasPdfPermissionOverride(outer)
      ? ALL_PDF_PERMISSIONS
      : normalisePdfPermissions(outer.permissions, outer.encryptionRevision);
  return {
    ...outer,
    ownerAuthenticated: false,
    encrypted: outer.encrypted || members.encrypted,
    permissions: outerAllowed & members.permissions,
    encryptionRevision: undefined,
  };
}

/** Applies owner policy and rejects low-quality-only printing, which this viewer cannot produce. */
export function canPrintPdf(access: PermissionAccess | undefined): boolean {
  return (
    pdfAllows(access, PdfPermissionFlag.Print) &&
    pdfAllows(access, PdfPermissionFlag.PrintHighQuality)
  );
}

export function pdfEditingLocked(access: PdfAccess | undefined): boolean {
  if (!access || signedPdfEditsBlocked(access)) return true;
  if (access.rightsManaged)
    return !pdfAllows(access, PdfPermissionFlag.ModifyContents);
  return access.encrypted;
}
