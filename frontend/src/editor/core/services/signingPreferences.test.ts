import { beforeEach, describe, expect, it } from "vitest";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import {
  forgetSigningPreferences,
  loadDriverPaths,
  loadLastSignMode,
  rememberDriverPath,
  rememberSignMode,
  signerFromCert,
} from "@editor/services/signingPreferences";

const cert = (
  overrides: Partial<HardwareCertificateInfo> = {},
): HardwareCertificateInfo => ({
  alias: "Anthony",
  source: "PKCS11",
  subject: "CN=Anthony",
  displaySubject: "CN=Anthony",
  issuer: "CN=CA",
  subjectCommonName: "Anthony",
  issuerCommonName: "CA",
  serialNumber: "01",
  keyAlgorithm: "RSA",
  notBefore: "2024-01-01T00:00:00Z",
  notAfter: "2028-01-01T00:00:00Z",
  expired: false,
  notYetValid: false,
  sha256: "aa",
  ...overrides,
});

describe("signingPreferences", () => {
  beforeEach(() => localStorage.clear());

  it("says where to find a token ID", () => {
    expect(
      signerFromCert(cert(), "Anthony", {
        pkcs11LibraryPath: "/lib/opensc-pkcs11.so",
        pkcs11Slot: 1,
      }),
    ).toMatchObject({
      pkcs11LibraryPath: "/lib/opensc-pkcs11.so",
      pkcs11Slot: 1,
    });
  });

  it("has no signer for the server's certificate", () => {
    expect(signerFromCert(cert({ source: "SERVER" }), "Server", {})).toBeNull();
  });

  it("reads junk in storage as no located software", () => {
    localStorage.setItem("stirling.certSign.driverPaths", "{not json");
    expect(loadDriverPaths()).toEqual([]);
  });

  it("stores only a known sign mode", () => {
    rememberSignMode("DEVICE");
    expect(localStorage.getItem("stirling.certSign.lastSource")).toBe("DEVICE");
    rememberSignMode("secret" as never);
    expect(localStorage.getItem("stirling.certSign.lastSource")).toBe("DEVICE");
  });

  it("forgets everything at once", () => {
    rememberSignMode("DEVICE");
    rememberDriverPath("/lib/opensc-pkcs11.so");
    forgetSigningPreferences();
    expect(loadLastSignMode()).toBeNull();
    expect(loadDriverPaths()).toEqual([]);
  });
});
