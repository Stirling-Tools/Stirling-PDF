import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Button } from "@editor/ui/Button";
import KeyWaitIndicator from "@editor/components/tools/certSign/KeyWaitIndicator";

const meta = {
  title: "Tools/Sign with Certificate/Parts/KeyWaitIndicator",
  component: KeyWaitIndicator,
  parameters: { layout: "padded" },
  args: {
    icon: "key-round",
    title: "Insert your security key or smart card",
    hint: "Your IDs appear here by themselves.",
  },
} satisfies Meta<typeof KeyWaitIndicator>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Stage: Story = {};

/** Two minutes on: the loop rests and a manual retry appears. */
export const StageStillWaiting: Story = {
  args: {
    hint: "Still not found? Check it's pushed all the way in.",
    resting: true,
    action: (
      <Button variant="secondary" size="sm" onClick={fn()}>
        Check again
      </Button>
    ),
  },
};

export const CompactSecurityKey: Story = {
  args: {
    variant: "compact",
    icon: "usb",
    title: "Insert your YubiKey 5 NFC",
    hint: undefined,
  },
};

export const CompactSmartCard: Story = {
  args: {
    variant: "compact",
    icon: "id-card",
    title: "Insert your smart card",
    hint: undefined,
  },
};
