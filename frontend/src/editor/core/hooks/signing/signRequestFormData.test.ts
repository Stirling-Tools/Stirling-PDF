import { describe, expect, it } from "vitest";
import { buildSignRequestFormData } from "@editor/hooks/signing/signRequestFormData";
import {
  defaultParameters,
  type CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

const parameters = (
  overrides: Partial<CertSignParameters>,
): CertSignParameters => ({ ...defaultParameters, ...overrides });

describe("buildSignRequestFormData", () => {
  it("names the account certificate USER_CERT and sends no password", () => {
    const form = buildSignRequestFormData(
      parameters({ signMode: "PERSONAL", password: "ignored" }),
      [],
    );
    expect(form.get("certType")).toBe("USER_CERT");
    expect(form.has("password")).toBe(false);
  });

  it("sends an uploaded keystore with its password", () => {
    const p12File = new File(["p12"], "me.p12");
    const form = buildSignRequestFormData(
      parameters({
        signMode: "MANUAL",
        certType: "PKCS12",
        p12File,
        password: "pw",
      }),
      [],
    );
    expect(form.get("certType")).toBe("PKCS12");
    expect(form.get("password")).toBe("pw");
    expect(form.get("p12File")).toBe(p12File);
  });

  it("sends the stamp the way cert-sign does: field, graphic, image and labels", () => {
    const signatureImage = new File(["png"], "sig.png", { type: "image/png" });
    const form = buildSignRequestFormData(
      parameters({
        signMode: "AUTO",
        showSignature: true,
        stampGraphic: "IMAGE",
        signatureImage,
        fieldName: "Buyer",
        name: "Alice",
        reason: "Approved",
      }),
      [],
    );
    expect(form.get("certType")).toBe("SERVER");
    expect(form.get("fieldName")).toBe("Buyer");
    expect(form.has("pageNumber")).toBe(false);
    expect(form.get("stampGraphic")).toBe("IMAGE");
    expect(form.get("signatureImage")).toBe(signatureImage);
    expect(form.get("name")).toBe("Alice");
    expect(form.get("reason")).toBe("Approved");
    expect(form.get("signedByLabel")).toContain("{name}");
    expect(form.get("timeZone")).toBeTruthy();
  });

  it("sends which device key and its certificate, never a PIN", () => {
    const form = buildSignRequestFormData(
      parameters({
        signMode: "DEVICE",
        certType: "PKCS11",
        alias: "card",
        pkcs11LibraryPath: "C:/opensc.dll",
        pkcs11Slot: 0,
        password: "1234",
      }),
      [],
      {
        alias: "card",
        source: "PKCS11",
        certificate: "MIIB",
      } as HardwareCertificateInfo,
    );
    expect(form.get("certType")).toBe("DEVICE");
    expect(form.get("deviceCertType")).toBe("PKCS11");
    expect(form.get("deviceCertificate")).toBe("MIIB");
    expect(form.get("alias")).toBe("card");
    expect(form.get("pkcs11Slot")).toBe("0");
    expect(form.has("password")).toBe(false);
  });

  it("adds placed marks as page fractions", () => {
    const form = buildSignRequestFormData(parameters({ signMode: "AUTO" }), [
      {
        id: "a",
        pageIndex: 1,
        x: 0.1,
        y: 0.2,
        width: 0.3,
        height: 0.1,
        signatureData: "data:image/png;base64,AA==",
        signatureType: "image",
      },
    ]);
    expect(JSON.parse(String(form.get("wetSignaturesData")))).toEqual([
      {
        type: "image",
        data: "data:image/png;base64,AA==",
        page: 1,
        x: 0.1,
        y: 0.2,
        width: 0.3,
        height: 0.1,
      },
    ]);
  });
});
