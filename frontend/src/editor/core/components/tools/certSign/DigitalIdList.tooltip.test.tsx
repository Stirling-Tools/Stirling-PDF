// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { expect, it, vi } from "vitest";
import DigitalIdList from "@editor/components/tools/certSign/DigitalIdList";
import { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, vars?: Record<string, string>) =>
      (fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => vars?.[k] ?? ""),
    i18n: { language: "en-US" },
  }),
}));

const cert: HardwareCertificateInfo = {
  alias: "connor",
  source: "WINDOWS_STORE",
  subject: "CN=Connor Yoh",
  displaySubject: "CN=Connor Yoh",
  issuer: "CN=Stirling PDF Inc. Root CA",
  subjectCommonName: "Connor Yoh",
  issuerCommonName: "Stirling PDF Inc. Root CA",
  serialNumber: "01",
  keyAlgorithm: "EC",
  notBefore: "2026-11-27T21:22:02Z",
  notAfter: "2027-11-27T21:22:02Z",
  expired: false,
  notYetValid: false,
  onToken: true,
};

it("shows issuer, full expiry and storage after a hover pause", async () => {
  render(
    <MantineProvider>
      <DigitalIdList
        certs={[cert]}
        onSelect={vi.fn()}
        loading={false}
        disabled={false}
      />
    </MantineProvider>,
  );
  const card = screen.getByRole("radio");
  fireEvent.click(card);
  fireEvent.focus(card);
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.mouseEnter(card);
  const tooltip = await screen.findByRole("tooltip", undefined, {
    timeout: 2000,
  });
  const expiry = new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
    new Date(cert.notAfter),
  );
  const inTooltip = within(tooltip);
  expect(
    inTooltip.getByText("Issued by Stirling PDF Inc. Root CA"),
  ).toBeTruthy();
  expect(inTooltip.getByText(`Expires ${expiry}`)).toBeTruthy();
  expect(inTooltip.getByText("On a security key or smart card")).toBeTruthy();
});

it.each(["connor", "Signing Certificate"])(
  "gives keyboard and touch users the same details as a card description (alias %s)",
  (alias) => {
    render(
      <MantineProvider>
        <DigitalIdList
          certs={[{ ...cert, alias }]}
          onSelect={vi.fn()}
          loading={false}
          disabled={false}
        />
      </MantineProvider>,
    );
    const card = screen.getByRole("radio");
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining("Issued by Stirling PDF Inc. Root CA"),
    );
    expect(card).toHaveAccessibleDescription(
      expect.stringContaining("On a security key or smart card"),
    );
  },
);
