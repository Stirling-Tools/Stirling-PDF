import { describe, expect, it } from "vitest";
import { withRightsManagedProtection } from "@editor/hooks/tools/getPdfInfo/rightsManagedInfo";
import type { RightsManagedProtection } from "@editor/services/rightsManagedPdf";

const protection = {
  label: {
    id: "label",
    name: "Confidential",
    parentName: null,
    color: null,
    sensitivity: 2,
  },
  owner: "owner@example.com",
  permissions: {
    view: true,
    print: false,
    copy: true,
    edit: false,
    comment: true,
    export: false,
    owner: false,
  },
} as unknown as RightsManagedProtection;

describe("withRightsManagedProtection", () => {
  it("reports the Purview protection instead of the decrypted copy's", () => {
    const info = withRightsManagedProtection(
      {
        Encryption: { IsEncrypted: false },
        SummaryData: { encrypted: false, Compliance: [] },
        BasicInfo: { "Number of pages": 8 },
      },
      protection,
    );
    expect(info.Encryption).toMatchObject({
      IsEncrypted: true,
      EncryptionAlgorithm: "Microsoft Purview",
      SensitivityLabel: "Confidential",
    });
    expect(info.Permissions).toMatchObject({
      Printing: "Not Allowed",
      Modifying: "Not Allowed",
      "Extracting Content": "Allowed",
      "Modifying annotations": "Allowed",
    });
    expect(info.SummaryData).toMatchObject({
      encrypted: true,
      restrictedPermissionsCount: 4,
      Compliance: [],
    });
    expect(info.BasicInfo).toEqual({ "Number of pages": 8 });
  });
});
