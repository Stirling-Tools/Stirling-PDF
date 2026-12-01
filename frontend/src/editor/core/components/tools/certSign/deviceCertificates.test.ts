import { describe, expect, it } from "vitest";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import {
  distinguishingSuffixes,
  expiryOf,
  isRemovable,
  isSystemCertificate,
  keyIcon,
  keyLocation,
  listedKey,
  mergeSources,
  nextValidityChange,
  type ListedCertificate,
} from "@editor/components/tools/certSign/deviceCertificates";

const NOW = new Date("2026-11-29T00:00:00Z");

function cert(
  overrides: Partial<HardwareCertificateInfo>,
): HardwareCertificateInfo {
  return {
    alias: "Anthony",
    source: "WINDOWS_STORE",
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
    ...overrides,
  };
}

const entry = (
  c: HardwareCertificateInfo,
  driverPath?: string,
): ListedCertificate => ({
  cert: c,
  key: listedKey(c, driverPath),
  driverPath,
});

describe("expiryOf", () => {
  it("flags a certificate inside the warning window as expiring soon", () => {
    const soon = cert({ notAfter: "2026-12-19T00:00:00Z" });
    expect(expiryOf(soon, NOW)).toMatchObject({ state: "soon", daysLeft: 20 });
  });

  it("trusts the backend's expired flag over the date", () => {
    expect(expiryOf(cert({ expired: true }), NOW).state).toBe("expired");
  });

  it("treats a past notAfter as expired even without the flag", () => {
    // A remembered ID carries no expired flag, only the date it was saved with.
    expect(
      expiryOf(cert({ notAfter: "2026-11-01T00:00:00Z" }), NOW).state,
    ).toBe("expired");
  });

  it("reports notBefore for a certificate that is not valid yet", () => {
    const future = cert({
      notYetValid: true,
      notBefore: "2027-01-01T00:00:00Z",
    });
    const expiry = expiryOf(future, NOW);
    expect(expiry.state).toBe("notYetValid");
    expect(expiry.date?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("expiryOf notBefore", () => {
  it("turns valid once notBefore passes, whatever the listed flag says", () => {
    const later = cert({
      notBefore: "2026-11-28T00:00:00Z",
      notYetValid: true,
    });
    expect(expiryOf(later, NOW).state).not.toBe("notYetValid");
    const future = cert({ notBefore: "2026-12-05T00:00:00Z" });
    expect(expiryOf(future, NOW).state).toBe("notYetValid");
  });
});

describe("nextValidityChange", () => {
  it("finds the soonest notBefore or notAfter still ahead", () => {
    const certs = [
      cert({
        notBefore: "2026-12-05T00:00:00Z",
        notAfter: "2028-01-01T00:00:00Z",
      }),
      cert({
        notBefore: "2024-01-01T00:00:00Z",
        notAfter: "2026-12-20T00:00:00Z",
      }),
    ];
    expect(nextValidityChange(certs, NOW)).toBe(
      new Date("2026-12-05T00:00:00Z").getTime(),
    );
  });

  it("is null when every date has passed", () => {
    expect(
      nextValidityChange(
        [
          cert({
            notBefore: "2024-01-01T00:00:00Z",
            notAfter: "2025-01-01T00:00:00Z",
          }),
        ],
        NOW,
      ),
    ).toBeNull();
  });
});

describe("isSystemCertificate", () => {
  it("matches certificates named only by a GUID", () => {
    const guid = "3f2a9c1e-8b7d-4e6f-a1b2-c3d4e5f6a7b8";
    expect(
      isSystemCertificate(cert({ alias: guid, subjectCommonName: guid })),
    ).toBe(true);
    expect(isSystemCertificate(cert({}))).toBe(false);
  });
});

describe("keyIcon and keyLocation", () => {
  it("reads where a key lives from onToken", () => {
    expect(keyIcon(cert({ onToken: true }))).toBe("key-round");
    expect(keyLocation(cert({ onToken: true }))).toEqual({
      kind: "tokenOrCard",
    });
    expect(keyIcon(cert({ onToken: false }))).toBe("laptop");
    expect(keyLocation(cert({ onToken: false }))).toEqual({ kind: "saved" });
    expect(keyIcon(cert({ onToken: null }))).toBe("key");
    expect(keyLocation(cert({ onToken: null }))).toEqual({ kind: "none" });
  });

  it("treats card software keys and onToken ones as removable", () => {
    expect(isRemovable(cert({ onToken: true }))).toBe(true);
    expect(isRemovable(cert({ source: "PKCS11", onToken: null }))).toBe(true);
    expect(isRemovable(cert({ onToken: false }))).toBe(false);
  });
});

describe("distinguishingSuffixes", () => {
  it("uses six characters when they already differ", () => {
    expect(distinguishingSuffixes(["aa111111", "bb222222"])).toEqual([
      "111111",
      "222222",
    ]);
  });

  it("lengthens until serials that share their last six characters differ", () => {
    expect(distinguishingSuffixes(["1abcdef0", "2abcdef0"])).toEqual([
      "1abcdef0",
      "2abcdef0",
    ]);
    expect(distinguishingSuffixes(["x91abcdef", "x82abcdef"])).toEqual([
      "1abcdef",
      "2abcdef",
    ]);
  });
});

describe("mergeSources", () => {
  it("keeps the OS-store copy of a certificate a token also lists", () => {
    const store = [entry(cert({ sha256: "aa" }))];
    const token = [
      entry(cert({ source: "PKCS11", sha256: "aa" }), "/lib.so"),
      entry(cert({ source: "PKCS11", sha256: "bb", alias: "B" }), "/lib.so"),
    ];
    const merged = mergeSources(store, token);
    expect(merged.map((e) => `${e.cert.source}:${e.cert.sha256}`)).toEqual([
      "WINDOWS_STORE:aa",
      "PKCS11:bb",
    ]);
  });
});
