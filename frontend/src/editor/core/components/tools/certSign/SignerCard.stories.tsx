import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import PinForm from "@editor/components/tools/certSign/PinForm";
import SignerCard from "@editor/components/tools/certSign/SignerCard";
import { identityFromCert } from "@editor/components/tools/certSign/SignerIdentity";
import {
  GOV_ID,
  type MockCert,
  OLD_CORP,
  toInfo,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";

const identityOf = (cert: MockCert, present = true) =>
  identityFromCert(
    toInfo(cert, "WINDOWS_STORE", { withDevice: true, present }),
  );

const meta = {
  title: "Tools/Sign with Certificate/Parts/SignerCard",
  component: SignerCard,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 320 }}>
        <Story />
      </div>
    ),
  ],
  args: {
    identity: identityOf(YUBIKEY),
    status: "ready",
    onChange: fn(),
    onRetry: fn(),
  },
} satisfies Meta<typeof SignerCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {};

export const Checking: Story = {
  args: { status: "checking" },
};

export const ExpiringSoon: Story = {
  args: { identity: identityOf(GOV_ID) },
};

export const Unplugged: Story = {
  args: { status: "absent", identity: identityOf(YUBIKEY, false) },
};

export const StillWaiting: Story = {
  args: {
    status: "absent",
    identity: identityOf(YUBIKEY, false),
    stillWaiting: true,
  },
};

/** A key only its PIN can find, so the card offers a retry from the start. */
export const UnpluggedManualRetry: Story = {
  args: {
    status: "absent",
    identity: identityOf(YUBIKEY, false),
    manualOnly: true,
  },
};

const pinFooter = (error?: string) => (
  <PinForm
    label="PIN for YubiKey 5 NFC"
    value=""
    onChange={fn()}
    onSubmit={fn()}
    submitting={false}
    error={error}
  />
);

export const Locked: Story = {
  args: { status: "locked", footer: pinFooter() },
};

export const WrongPin: Story = {
  args: {
    status: "locked",
    footer: pinFooter("Wrong PIN. Too many tries lock the key."),
    shake: 1,
  },
};

export const Expired: Story = {
  args: { status: "expired", identity: identityOf(OLD_CORP) },
};
