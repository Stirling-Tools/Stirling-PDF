import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  identityFromCert,
  SignerIdentityRow,
} from "@editor/components/tools/certSign/SignerIdentity";
import {
  CERTS,
  ENTRA,
  GOV_ID,
  toInfo,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

const meta = {
  title: "Tools/Sign with Certificate/Parts/SignerIdentity",
  component: SignerIdentityRow,
  parameters: { layout: "padded" },
  args: {
    identity: identityFromCert(toInfo(YUBIKEY, "WINDOWS_STORE")),
  },
} satisfies Meta<typeof SignerIdentityRow>;
export default meta;
type Story = StoryObj<typeof meta>;

const Rows = ({ certs }: { certs: HardwareCertificateInfo[] }) => (
  <div style={{ display: "grid", gap: 12, maxWidth: 320 }}>
    {certs.map((cert) => (
      <SignerIdentityRow key={cert.alias} identity={identityFromCert(cert)} />
    ))}
  </div>
);

export const Row: Story = {};

/** Every listed ID, including an expired and an expiring one. */
export const EveryId: Story = {
  render: () => <Rows certs={CERTS.map((c) => toInfo(c, "WINDOWS_STORE"))} />,
};

/** One row per icon: on a token, read by card software, saved here, location unknown, and the server's own. */
export const WhereKeysLive: Story = {
  render: () => (
    <Rows
      certs={[
        toInfo(YUBIKEY, "WINDOWS_STORE"),
        toInfo(GOV_ID, "PKCS11"),
        {
          ...toInfo(YUBIKEY, "WINDOWS_STORE"),
          alias: "Software ID",
          onToken: false,
        },
        {
          ...toInfo(ENTRA, "WINDOWS_STORE"),
          alias: "Unknown location",
          onToken: null,
        },
        { ...toInfo(GOV_ID, "WINDOWS_STORE"), source: "SERVER", onToken: null },
      ]}
    />
  ),
};
