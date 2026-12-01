import { beforeEach, describe, expect, it } from "vitest";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import {
  forgetSigner,
  forgetSigningHistory,
  loadDriverPaths,
  loadLastSignMode,
  loadRecentSigners,
  rememberDriverPath,
  rememberSigner,
  rememberSignMode,
  signerFromCert,
} from "@editor/services/recentSignerStore";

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

describe("recentSignerStore", () => {
  beforeEach(() => localStorage.clear());

  it("stores where to find a token ID but never a PIN", () => {
    const signer = signerFromCert(cert(), "Anthony", {
      pkcs11LibraryPath: "/lib/opensc-pkcs11.so",
      pkcs11Slot: 1,
    });
    expect(signer).not.toBeNull();
    rememberSigner(signer!);
    const stored = localStorage.getItem("stirling.certSign.recentSigners");
    expect(stored).toContain("opensc-pkcs11.so");
    expect(stored).not.toMatch(/pin|password/i);
  });

  it("keeps one entry per certificate, newest first, and forgets on request", () => {
    rememberSigner(signerFromCert(cert(), "Anthony", {}, 1)!);
    rememberSigner(
      signerFromCert(cert({ alias: "B", sha256: "bb" }), "B", {}, 2)!,
    );
    rememberSigner(signerFromCert(cert(), "Anthony", {}, 3)!);
    expect(loadRecentSigners().map((s) => s.sha256)).toEqual(["aa", "bb"]);

    forgetSigner(cert());
    expect(loadRecentSigners().map((s) => s.sha256)).toEqual(["bb"]);
  });

  it("never remembers the server's certificate", () => {
    expect(signerFromCert(cert({ source: "SERVER" }), "Server", {})).toBeNull();
  });

  it("reads junk in storage as no history", () => {
    localStorage.setItem("stirling.certSign.recentSigners", "{not json");
    expect(loadRecentSigners()).toEqual([]);
  });

  it("forgets the whole history at once", () => {
    rememberSigner(signerFromCert(cert(), "Anthony", {})!);
    rememberSignMode("DEVICE");
    rememberDriverPath("/lib/opensc-pkcs11.so");
    forgetSigningHistory();
    expect(loadRecentSigners()).toEqual([]);
    expect(loadLastSignMode()).toBeNull();
    expect(loadDriverPaths()).toEqual([]);
  });
});
