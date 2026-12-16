import { useEffect } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { RulerScaleSettingsButton } from "@editor/components/viewer/RulerScaleSettingsButton";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";
import { useMeasurements } from "@editor/contexts/MeasurementContext";
import type { MeasureScale } from "@editor/utils/measurementTypes";

function SeedScale({ scale }: { scale: MeasureScale | null }) {
  const { setScale } = useMeasurements();
  useEffect(() => setScale(scale, { kind: "all" }), [scale, setScale]);
  return null;
}

const meta = {
  title: "Viewer/RulerScaleSettingsButton",
  component: RulerScaleSettingsButton,
  args: { label: "Scale", tooltipPosition: "top" },
  parameters: { scale: null },
  decorators: [
    (Story, { parameters }) => (
      <ViewerStoryProviders>
        <SeedScale scale={parameters.scale} />
        <div style={{ padding: "28rem 16px 16px" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
} satisfies Meta<typeof RulerScaleSettingsButton>;
export default meta;

type Story = StoryObj<typeof meta>;

export const NotSet: Story = {};

export const Ratio: Story = {
  parameters: { scale: { factor: 0.0352778, ratio: 100, unit: "m" } },
};

export const Unit: Story = {
  parameters: { scale: { factor: 0.0352778, ratio: null, unit: "cm" } },
};

export const Open: Story = {
  parameters: Ratio.parameters,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button"));
  },
};
