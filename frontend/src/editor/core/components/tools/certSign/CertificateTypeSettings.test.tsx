// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { expect, it, vi } from "vitest";
import CertificateTypeSettings from "@editor/components/tools/certSign/CertificateTypeSettings";
import { defaultParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: { hardwareSigningAvailable: true } }),
}));

it("forgets a device PIN when the signer switches to an uploaded certificate", () => {
  const change = vi.fn();
  render(
    <MantineProvider>
      <CertificateTypeSettings
        parameters={{
          ...defaultParameters,
          signMode: "DEVICE",
          certType: "PKCS11",
          password: "1234",
        }}
        onParameterChange={change}
      />
    </MantineProvider>,
  );
  fireEvent.click(screen.getByText(/upload/i));
  expect(change).toHaveBeenCalledWith("signMode", "MANUAL");
  expect(change).toHaveBeenCalledWith("password", "");
});
