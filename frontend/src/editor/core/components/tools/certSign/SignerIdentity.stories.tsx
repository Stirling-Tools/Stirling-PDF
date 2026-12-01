import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  identityFromCert,
  SignerIdentityRow,
} from "@editor/components/tools/certSign/SignerIdentity";
import {
  CERTS,
  GOV_ID,
  NITRO_A,
  toInfo,
  YUBIKEY,
} from "@editor/components/tools/certSign/signerFixtures";
import type { HardwareCertificateInfo } from "@editor/services/hardwareSigningService";

const meta = {
  title: "Tools/Sign with Certificate/Parts/SignerIdentity",
  component: SignerIdentityRow,
  parameters: { layout: "padded" },
  args: {
    identity: identityFromCert(
      toInfo(YUBIKEY, "WINDOWS_STORE", { withDevice: true }),
    ),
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

/** One row per kind of device the backend can name, plus an expired and an expiring ID. */
export const EveryDeviceKind: Story = {
  render: () => (
    <Rows
      certs={[...CERTS, NITRO_A].map((c) =>
        toInfo(c, "WINDOWS_STORE", { withDevice: true }),
      )}
    />
  ),
};

/** A backend that does not name the device: the icon says only whether the key is on a token. */
export const WithoutDeviceInfo: Story = {
  render: () => (
    <Rows
      certs={[
        toInfo(YUBIKEY, "WINDOWS_STORE", { withDevice: false }),
        toInfo(GOV_ID, "PKCS11", { withDevice: false }),
        {
          ...toInfo(YUBIKEY, "WINDOWS_STORE", { withDevice: false }),
          alias: "Software ID",
          onToken: false,
        },
      ]}
    />
  ),
};
