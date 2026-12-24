import type { Meta, StoryObj } from "@storybook/react-vite";
import { RedactionSaveWarningModal } from "@editor/components/viewer/RedactionSaveWarningModal";

const meta = {
  title: "Viewer/RedactionSaveWarningModal",
  component: RedactionSaveWarningModal,
} satisfies Meta<typeof RedactionSaveWarningModal>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    opened: true,
    onConfirm: () => {},
    onCancel: () => {},
  },
};
