import { describe, expect, it } from "vitest";
import { PdfPermissionFlag } from "@embedpdf/models";
import type { PdfAccess } from "@editor/services/pdfAccessService";
import {
  ALL_PDF_PERMISSIONS,
  canPrintPdf,
  combinePreviewPdfAccess,
  normalisePdfPermissions,
  pdfAllows,
  pdfEditingLocked,
} from "@editor/services/pdfPermissions";

const base: PdfAccess = {
  password: "",
  encrypted: true,
  requiresOpeningPassword: false,
  signed: false,
  ownerAuthenticated: false,
  honorOwnerPasswords: true,
  permissions: 0,
  pageCount: 1,
};

const access = (overrides: Partial<PdfAccess> = {}): PdfAccess => ({
  ...base,
  encrypted: true,
  permissions: ALL_PDF_PERMISSIONS,
  ...overrides,
});

describe("pdfEditingLocked", () => {
  it("locks an unread or password-encrypted file", () => {
    expect(pdfEditingLocked(undefined)).toBe(true);
    expect(pdfEditingLocked(base)).toBe(true);
    expect(pdfEditingLocked({ ...base, encrypted: false })).toBe(false);
  });

  it("follows the edit right on a Microsoft Purview protected file", () => {
    const purview = { ...base, rightsManaged: true };
    expect(
      pdfEditingLocked({
        ...purview,
        permissions: PdfPermissionFlag.ModifyContents,
      }),
    ).toBe(false);
    expect(
      pdfEditingLocked({ ...purview, permissions: PdfPermissionFlag.Print }),
    ).toBe(true);
  });
});

describe("combinePreviewPdfAccess", () => {
  it("narrows outer permissions to the member restrictions", () => {
    const combined = combinePreviewPdfAccess(access(), {
      permissions: normalisePdfPermissions(4 | 8, 4),
      encrypted: true,
    });

    expect(combined).toBeDefined();
    expect(pdfAllows(combined, PdfPermissionFlag.Print)).toBe(true);
    expect(pdfAllows(combined, PdfPermissionFlag.CopyContents)).toBe(false);
    expect(canPrintPdf(combined)).toBe(false);
  });

  it("keeps member restrictions when the outer portfolio is unencrypted", () => {
    const combined = combinePreviewPdfAccess(access({ encrypted: false }), {
      permissions: normalisePdfPermissions(4, 4),
      encrypted: true,
    });

    expect(combined?.encrypted).toBe(true);
    expect(pdfAllows(combined, PdfPermissionFlag.CopyContents)).toBe(false);
  });

  it("leaves restrictions to the owner policy override", () => {
    const combined = combinePreviewPdfAccess(
      access({ honorOwnerPasswords: false }),
      {
        permissions: 0,
        encrypted: true,
      },
    );

    expect(
      combined && pdfAllows(combined, PdfPermissionFlag.CopyContents),
    ).toBe(true);
  });
});
