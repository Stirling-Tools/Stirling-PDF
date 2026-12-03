import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import PinForm from "@editor/components/tools/certSign/PinForm";

const meta = {
  title: "Tools/Sign with Certificate/Parts/PinForm",
  component: PinForm,
  parameters: { layout: "padded" },
  args: {
    label: "PIN for YubiKey 5 NFC",
    value: "",
    onChange: fn(),
    onSubmit: fn(),
    submitting: false,
  },
  render: function Render(args) {
    const [pin, setPin] = useState(args.value);
    return (
      <div style={{ maxWidth: 320 }}>
        <PinForm {...args} value={pin} onChange={setPin} />
      </div>
    );
  },
} satisfies Meta<typeof PinForm>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const EnterSubmits: Story = {
  play: async ({ args, canvasElement }) => {
    const field = within(canvasElement).getByLabelText("PIN for YubiKey 5 NFC");
    await userEvent.type(field, "123456{Enter}");
    await expect(args.onSubmit).toHaveBeenCalledOnce();
  },
};

export const Checking: Story = {
  args: { value: "123456", submitting: true },
};

export const Rejected: Story = {
  args: { error: "Wrong PIN. Too many tries lock the key." },
};
