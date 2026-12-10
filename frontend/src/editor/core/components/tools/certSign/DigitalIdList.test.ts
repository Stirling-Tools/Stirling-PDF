import { describe, expect, it } from "vitest";
import {
  digitalIdName,
  shownDigitalIds,
} from "@editor/components/tools/certSign/DigitalIdList";
import { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

const cert = (subjectCommonName: string): HardwareCertificateInfo => ({
  alias: "alias",
  source: "WINDOWS_STORE",
  subject: `CN=${subjectCommonName}`,
  displaySubject: subjectCommonName,
  issuer: "CN=Issuer",
  subjectCommonName,
  issuerCommonName: "Issuer",
  serialNumber: "01",
  keyAlgorithm: "RSA",
  notBefore: "2026-01-01T00:00:00Z",
  notAfter: "2027-01-01T00:00:00Z",
  expired: false,
  notYetValid: false,
});

describe("digitalIdName", () => {
  it("hides an ICP-Brasil CPF or CNPJ suffix", () => {
    expect(digitalIdName(cert("JOAO DA SILVA:12345678901"))).toBe(
      "JOAO DA SILVA",
    );
    expect(digitalIdName(cert("EMPRESA LTDA:12345678000199"))).toBe(
      "EMPRESA LTDA",
    );
  });

  it("leaves other names alone", () => {
    expect(digitalIdName(cert("Connor Yoh"))).toBe("Connor Yoh");
    expect(digitalIdName(cert("Ticket:123"))).toBe("Ticket:123");
  });

  it("hides the tax ID in a Windows friendly name too", () => {
    const guidCert = {
      ...cert("1f2e3d4c-5b6a-4789-8abc-def012345678"),
      alias: "JOAO DA SILVA:12345678901",
    };
    expect(digitalIdName(guidCert)).toBe("JOAO DA SILVA");
  });
});

describe("shownDigitalIds", () => {
  const signing = { ...cert("Jane Doe"), alias: "sign" };
  const login = { ...cert("Jane Doe"), alias: "auth", loginOnly: true };

  it("hides a login cert when a signing cert is available", () => {
    expect(shownDigitalIds([login, signing])).toEqual([signing]);
  });

  it("keeps login certs when they are all there is", () => {
    expect(shownDigitalIds([login])).toEqual([login]);
  });

  it("keeps a valid login cert when the signing cert has expired", () => {
    const expired = { ...signing, expired: true };
    expect(shownDigitalIds([login, expired])).toEqual([login, expired]);
  });
});
