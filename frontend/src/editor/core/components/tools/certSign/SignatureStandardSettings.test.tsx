// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { expect, it, vi } from "vitest";
import { SignatureStandardSettings } from "@editor/components/tools/certSign/SignatureStandardSettings";
import type {
  CertificationLevel,
  CertSignParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: {} }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

function setup(certificationLevel: CertificationLevel, alreadySigned = false) {
  const onParameterChange = vi.fn();
  const parameters = {
    certificationLevel,
    signatureLevel: "AUTO",
  } as CertSignParameters;
  render(
    <MantineProvider>
      <SignatureStandardSettings
        parameters={parameters}
        onParameterChange={onParameterChange}
        alreadySigned={alreadySigned}
      />
    </MantineProvider>,
  );
  return { onParameterChange };
}

it("lists lock options from least to most strict and explains the choice", () => {
  const { onParameterChange } = setup(0);
  screen.getByText(/A standard digital signature/);
  fireEvent.click(screen.getByDisplayValue("Don't lock (normal signature)"));
  expect(
    screen
      .getAllByRole("option")
      .slice(-4)
      .map((option) => option.textContent),
  ).toEqual([
    "Don't lock (normal signature)",
    "Allow comments, form filling and signatures",
    "Allow form filling and signatures",
    "Allow no changes",
  ]);
  fireEvent.click(screen.getByText("Allow no changes"));
  expect(onParameterChange).toHaveBeenCalledWith("certificationLevel", 1);
});

it("disables locking when a selected PDF is already signed", () => {
  setup(2, true);
  expect(
    screen.getByDisplayValue("Don't lock (normal signature)"),
  ).toBeDisabled();
  screen.getByText(/already signed, so it can't be locked/);
});
