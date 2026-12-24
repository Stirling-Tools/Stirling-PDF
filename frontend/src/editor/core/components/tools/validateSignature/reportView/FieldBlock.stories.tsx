import type { Meta, StoryObj } from "@storybook/react-vite";
import FieldBlock from "@editor/components/tools/validateSignature/reportView/FieldBlock";

// FieldBlock is a plain function that returns a JSX element (called directly
// as `FieldBlock(label, value)`), not a React component consumed via JSX
// props, so every story renders it through a `render` override instead of
// `args`.
const meta = {
  title: "Tools/Validate PDF Signature/Parts/ReportView/FieldBlock",
  decorators: [
    (Story) => (
      <dl className="field-list">
        <Story />
      </dl>
    ),
  ],
} satisfies Meta;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => FieldBlock("Signer Name", "Jane Doe"),
};

export const EmptyValue: Story = {
  render: () => FieldBlock("Reason", ""),
};
