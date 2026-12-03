import type { ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import PinForm from "@editor/components/tools/certSign/PinForm";
import SignerPicker from "@editor/components/tools/certSign/SignerPicker";
import { listedKey } from "@editor/components/tools/certSign/deviceCertificates";
import {
  CERTS,
  ENTRA,
  type MockCert,
  OLD_CORP,
  OPENSC,
  remembered,
  storeList,
  YUBIKEY_PIV,
} from "@editor/components/tools/certSign/signerFixtures";
import { toPickerEntries } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import type { RecentSigner } from "@editor/services/recentSignerStore";

/** The picker's rows for these Windows store IDs, built the way the tool builds them. */
const entriesFor = (certs: MockCert[], recent: RecentSigner[] = []) =>
  toPickerEntries(
    storeList("next", certs).map((cert) => ({ cert, key: listedKey(cert) })),
    recent,
  );

const meta = {
  title: "Tools/Sign with Certificate/Parts/SignerPicker",
  component: SignerPicker,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 320 }}>
        <Story />
      </div>
    ),
  ],
  args: {
    entries: entriesFor(CERTS),
    lockedTokens: [],
    renderUnlock: (): ReactNode => null,
    openLockedKey: null,
    onOpenLocked: fn(),
    onChoose: fn(),
    onForget: fn(),
    onRefresh: fn(),
    refreshing: false,
    disabled: false,
  },
} satisfies Meta<typeof SignerPicker>;
export default meta;
type Story = StoryObj<typeof meta>;

export const YourIds: Story = {};

/** The last ID used comes first and can be forgotten. */
export const Remembered: Story = {
  args: {
    entries: entriesFor(CERTS, [remembered(ENTRA, "WINDOWS_STORE")]),
  },
};

export const ManyIds: Story = {
  args: {
    entries: entriesFor([
      ...CERTS,
      ...Array.from({ length: 6 }, (_, i) => ({
        ...ENTRA,
        alias: `Team signer ${i + 1}`,
        cn: `Team signer ${i + 1}`,
        issuer: "Team Signing CA",
        serial: `${i}abcabcabcabc${i}`,
      })),
    ]),
  },
};

export const AllExpired: Story = {
  args: { entries: entriesFor([OLD_CORP]) },
};

/** Card software whose key a backend without PIN-less listing can only read after the PIN. */
export const LockedCardSoftware: Story = {
  args: {
    lockedTokens: [
      {
        key: OPENSC.path,
        path: OPENSC.path,
        name: OPENSC.name,
        alreadyListed: false,
        empty: false,
        pinPad: false,
      },
      {
        key: YUBIKEY_PIV.path,
        path: YUBIKEY_PIV.path,
        name: YUBIKEY_PIV.name,
        alreadyListed: false,
        empty: false,
        pinPad: false,
      },
    ],
    openLockedKey: OPENSC.path,
    renderUnlock: () => (
      <PinForm
        label="PIN for your key"
        value=""
        onChange={fn()}
        onSubmit={fn()}
        submitting={false}
      />
    ),
  },
};

export const Refreshing: Story = {
  args: { refreshing: true },
};
