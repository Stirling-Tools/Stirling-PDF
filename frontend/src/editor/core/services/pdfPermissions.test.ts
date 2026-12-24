import { describe, expect, it } from "vitest";
import { PdfPermissionFlag } from "@embedpdf/models";

import type { PdfAccess } from "@editor/services/pdfAccessService";
import {
  ALL_PDF_PERMISSIONS,
  canPrintPdf,
  combinePreviewPdfAccess,
  normalisePdfPermissions,
  pdfAllows,
} from "@editor/services/pdfPermissions";

const access = (overrides: Partial<PdfAccess> = {}): PdfAccess => ({
  password: "",
  encrypted: true,
  signed: false,
  ownerAuthenticated: false,
  permissions: ALL_PDF_PERMISSIONS,
  pageCount: 1,
  ...overrides,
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
