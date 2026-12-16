import type { Meta, StoryObj } from "@storybook/react-vite";
import SignControlsPanel from "@editor/components/tools/certSign/panels/SignControlsPanel";
import type { SignParameters } from "@editor/hooks/tools/sign/useSignParameters";

const meta = {
  title: "CertSign/SignControlsPanel",
  component: SignControlsPanel,
  parameters: { layout: "padded" },
} satisfies Meta<typeof SignControlsPanel>;
export default meta;

type Story = StoryObj<typeof meta>;

const textSignatureConfig: SignParameters = {
  signatureType: "text",
  signerName: "Alice Anderson",
  fontFamily: "Helvetica",
  fontSize: 16,
  textColor: "#000000",
  signatureData: "Alice Anderson",
};

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export const Default: Story = {
  args: {
    placementMode: false,
    onPlacementModeChange: () => {},
    onSignatureSelected: () => {},
    signatureConfig: textSignatureConfig,
    previews: [
      {
        id: "a",
        pageIndex: 0,
        x: 0.4,
        y: 0.7,
        width: 0.2,
        height: 0.05,
        signatureData: PNG,
        signatureType: "image",
      },
    ],
    canUndo: true,
  },
};

export const Placing: Story = {
  args: {
    ...Default.args,
    placementMode: true,
  },
};

export const NothingPlaced: Story = {
  args: {
    ...Default.args,
    previews: [],
    canUndo: false,
  },
};
