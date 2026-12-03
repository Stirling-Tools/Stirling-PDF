import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import SignerPicker from "@editor/components/tools/certSign/SignerPicker";
import { listedKey } from "@editor/components/tools/certSign/deviceCertificates";
import {
  CERTS,
  ENTRA,
  type MockCert,
  NITRO_A,
  NITRO_B,
  OLD_CORP,
  remembered,
  storeList,
} from "@editor/components/tools/certSign/signerFixtures";
import { toPickerEntries } from "@editor/hooks/tools/certSign/useHardwareKeyFlow";
import type { RecentSigner } from "@editor/services/recentSignerStore";

/** The picker's rows for these Windows store IDs, built the way the tool builds them. */
const entriesFor = (
  certs: MockCert[],
  recent: RecentSigner[] = [],
  fresh: MockCert[] = [],
) => {
  const listed = storeList(certs).map((cert) => ({
    cert,
    key: listedKey(cert),
  }));
  const freshAliases = new Set(fresh.map((c) => c.alias));
  return toPickerEntries(
    listed,
    recent,
    new Set(
      listed.filter((e) => freshAliases.has(e.cert.alias)).map((e) => e.key),
    ),
  );
};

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

/** IDs just read off a card with its PIN: listed first and tinted until the tool is next opened. */
export const JustReadFromCard: Story = {
  args: {
    entries: entriesFor([...CERTS, NITRO_A, NITRO_B], [], [NITRO_A, NITRO_B]),
  },
};

export const Refreshing: Story = {
  args: { refreshing: true },
};
