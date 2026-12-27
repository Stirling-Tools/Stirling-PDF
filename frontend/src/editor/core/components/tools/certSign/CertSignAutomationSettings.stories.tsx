import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent } from "storybook/test";
import CertSignAutomationSettings from "@editor/components/tools/certSign/CertSignAutomationSettings";
import {
  CertSignParameters,
  defaultParameters,
} from "@editor/hooks/tools/certSign/useCertSignParameters";

const meta = {
  title: "Tools/Sign with Certificate/Parts/CertSignAutomationSettings",
  component: CertSignAutomationSettings,
  parameters: { layout: "padded" },
  args: {
    parameters: defaultParameters,
    onParameterChange: () => {},
  },
} satisfies Meta<typeof CertSignAutomationSettings>;
export default meta;
type Story = StoryObj<typeof meta>;

function SettingsDemo({
  initialParameters = defaultParameters,
  disabled,
}: {
  initialParameters?: CertSignParameters;
  disabled?: boolean;
}) {
  const [parameters, setParameters] =
    useState<CertSignParameters>(initialParameters);

  return (
    <CertSignAutomationSettings
      parameters={parameters}
      onParameterChange={(key, value) =>
        setParameters((prev) => ({ ...prev, [key]: value }))
      }
      disabled={disabled}
    />
  );
}

export const Default: Story = {
  render: () => <SettingsDemo />,
};

export const AutoSignMode: Story = {
  render: () => (
    <SettingsDemo
      initialParameters={{
        ...defaultParameters,
        signMode: "AUTO",
      }}
    />
  ),
};

export const Disabled: Story = {
  render: () => <SettingsDemo disabled />,
};

export const SavedSignatureField: Story = {
  render: () => (
    <SettingsDemo
      initialParameters={{
        ...defaultParameters,
        showSignature: true,
        fieldName: "Approval",
      }}
    />
  ),
  play: async ({ canvas }) => {
    await canvas.findByText("Signs into the field “Approval”");
    await expect(canvas.queryByRole("textbox", { name: "Page" })).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Use custom position" }),
    );
    await expect(
      await canvas.findByRole("textbox", { name: "Page" }),
    ).toHaveValue("1");
  },
};
