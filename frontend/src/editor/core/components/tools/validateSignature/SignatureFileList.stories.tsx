import type { Meta, StoryObj } from "@storybook/react-vite";
import { SignatureFileList } from "@editor/components/tools/validateSignature/SignatureFileList";
import type {
  SignatureValidationReportEntry,
  SignatureValidationSignature,
} from "@editor/types/validateSignature";

const signature = (
  signerName: string,
  overrides: Partial<SignatureValidationSignature> = {},
) =>
  ({
    id: signerName,
    signerName,
    valid: true,
    chainValid: true,
    trustValid: true,
    notExpired: true,
    coversEntireDocument: true,
    certificationViolations: [],
    ...overrides,
  }) as SignatureValidationSignature;

const entry = (fileName: string, signatures: SignatureValidationSignature[]) =>
  ({
    fileId: fileName,
    fileName,
    signatures,
    error: null,
  }) as SignatureValidationReportEntry;

const untrusted = { trustValid: false };
const tampered = { valid: false };

const meta = {
  title: "Tools/Validate PDF Signature/Parts/SignatureFileList",
  component: SignatureFileList,
  decorators: [
    (Story) => (
      <div style={{ width: 330 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SignatureFileList>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SeveralFiles: Story = {
  args: {
    results: [
      entry("contract-signed.pdf", [
        signature("Jane Doe"),
        signature("John Smith"),
        signature("Test Seal"),
      ]),
      entry("supplier-agreement.pdf", [
        signature("Jane Doe"),
        signature("Test Seal", untrusted),
        signature("John Smith", tampered),
      ]),
      entry("board-minutes.pdf", [
        signature("Amir Khan"),
        signature("Jane Doe", untrusted),
        signature("Test Seal"),
      ]),
      entry("draft.pdf", []),
    ],
  },
};
