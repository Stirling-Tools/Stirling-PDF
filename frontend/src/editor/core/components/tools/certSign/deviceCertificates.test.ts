import { describe, expect, it } from "vitest";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";
import {
  digitalIdName,
  distinguishingSuffixes,
  expiryOf,
  insertPrompt,
  isRemovable,
  isSystemCertificate,
  keyIcon,
  keyLocation,
  listedKey,
  mergeSources,
  nextValidityChange,
  withoutLoginCertificates,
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

describe("digitalIdName", () => {
  it("hides an ICP-Brasil CPF or CNPJ suffix", () => {
    expect(
      digitalIdName(cert({ subjectCommonName: "JOAO DA SILVA:12345678901" })),
    ).toBe("JOAO DA SILVA");
    expect(
      digitalIdName(cert({ subjectCommonName: "EMPRESA LTDA:12345678000199" })),
    ).toBe("EMPRESA LTDA");
  });

  it("leaves other names alone", () => {
    expect(digitalIdName(cert({ subjectCommonName: "Ticket:123" }))).toBe(
      "Ticket:123",
    );
  });

  it("hides the tax ID in a Windows friendly name too", () => {
    const guidNamed = cert({
      subjectCommonName: "1f2e3d4c-5b6a-4789-8abc-def012345678",
      alias: "JOAO DA SILVA:12345678901",
    });
    expect(digitalIdName(guidNamed)).toBe("JOAO DA SILVA");
  });
});

describe("withoutLoginCertificates", () => {
  const signing = { cert: cert({ alias: "sign" }) };
  const login = { cert: cert({ alias: "auth", loginOnly: true }) };

  it("hides a login cert when a signing cert is available", () => {
    expect(withoutLoginCertificates([login, signing], NOW)).toEqual([signing]);
  });

  it("keeps login certs when they are all there is", () => {
    expect(withoutLoginCertificates([login], NOW)).toEqual([login]);
  });

  it("keeps a valid login cert when the signing cert has expired", () => {
    const expired = { cert: cert({ alias: "sign", expired: true }) };
    expect(withoutLoginCertificates([login, expired], NOW)).toEqual([
      login,
      expired,
    ]);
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
  it("prefers backend device metadata", () => {
    const yubikey = cert({
      device: { kind: "usb-token", label: "YubiKey 5 NFC" },
    });
    expect(keyIcon(yubikey)).toBe("usb");
    expect(keyLocation(yubikey)).toEqual({
      kind: "labelled",
      label: "YubiKey 5 NFC",
    });
  });

  it("names the reader for a smart card and never guesses a product", () => {
    const card = cert({
      device: { kind: "smart-card", label: "Identiv uTrust 3700 F" },
    });
    expect(keyLocation(card)).toEqual({
      kind: "smartCardIn",
      reader: "Identiv uTrust 3700 F",
    });
    expect(insertPrompt(card)).toEqual({ kind: "smartCard" });
  });

  it("uses a fingerprint only for Windows Hello or Touch ID", () => {
    expect(
      keyIcon(cert({ device: { kind: "platform", label: "Windows Hello" } })),
    ).toBe("fingerprint");
    expect(
      keyIcon(cert({ device: { kind: "platform", label: "TPM 2.0" } })),
    ).toBe("cpu");
  });

  it("falls back to onToken without device metadata", () => {
    expect(keyIcon(cert({ onToken: true }))).toBe("key-round");
    expect(keyLocation(cert({ onToken: true }))).toEqual({
      kind: "tokenOrCard",
    });
    expect(keyIcon(cert({ onToken: false }))).toBe("laptop");
    expect(keyLocation(cert({ onToken: false }))).toEqual({ kind: "saved" });
    expect(keyIcon(cert({ onToken: null }))).toBe("key");
    expect(keyLocation(cert({ onToken: null }))).toEqual({ kind: "none" });
  });

  it("asks for a named key only when the device reported the name", () => {
    expect(
      insertPrompt(cert({ device: { kind: "usb-token", label: "YubiKey" } })),
    ).toEqual({ kind: "named", device: "YubiKey" });
    expect(insertPrompt(cert({ onToken: true }))).toEqual({
      kind: "securityKey",
    });
  });

  it("treats tokens as removable and platform keys as fixed", () => {
    expect(isRemovable(cert({ onToken: true }))).toBe(true);
    expect(
      isRemovable(cert({ device: { kind: "platform", label: "TPM" } })),
    ).toBe(false);
    expect(
      isRemovable(
        cert({ device: { kind: "unknown", label: "X", removable: true } }),
      ),
    ).toBe(true);
  });
});

describe("an unclassified device", () => {
  const unknown = cert({
    onToken: true,
    device: { kind: "unknown", label: "", removable: null },
  });

  it("keeps the onToken fallback", () => {
    expect(isRemovable(unknown)).toBe(true);
    expect(keyIcon(unknown)).toBe("key-round");
    expect(keyLocation(unknown)).toEqual({ kind: "tokenOrCard" });
  });

  it("still shows a label it reported", () => {
    expect(
      keyLocation(
        cert({
          device: { kind: "unknown", label: "Reader X", removable: null },
        }),
      ),
    ).toEqual({ kind: "labelled", label: "Reader X" });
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
  it("keeps a readable token copy over a store copy whose device is out", () => {
    const sha256 = "ab".repeat(32);
    const store: ListedCertificate = {
      cert: cert({
        sha256,
        device: { kind: "smart-card", label: "Reader", present: false },
      }),
      key: "store",
    };
    const token: ListedCertificate = {
      cert: cert({ source: "PKCS11", sha256 }),
      key: "token",
      driverPath: "/opensc",
    };
    expect(mergeSources([store], [token]).map((e) => e.key)).toEqual(["token"]);
  });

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
