import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  identityFromCert,
  SignerIdentityRow,
} from "@editor/components/tools/certSign/SignerIdentity";
import {
  CERTS,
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

/** The icon says only whether the key is on a token, read by card software or saved here. */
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
      ]}
    />
  ),
};
