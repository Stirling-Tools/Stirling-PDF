import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import TokenAdvanced from "@editor/components/tools/certSign/TokenAdvanced";
import {
  OPENSC,
  WINDOWS_CAPS,
} from "@editor/components/tools/certSign/signerFixtures";

const detectedPaths = WINDOWS_CAPS.detectedLibraries.map((l) => l.path);

const meta = {
  title: "Tools/Sign with Certificate/Parts/TokenAdvanced",
  component: TokenAdvanced,
  parameters: { layout: "padded" },
  args: {
    libraries: WINDOWS_CAPS.detectedLibraries,
    detectedPaths,
    libraryPath: OPENSC.path,
    locate: false,
    onLibraryChange: fn(),
    onSlotChange: fn(),
    disabled: false,
  },
  render: function Render(args) {
    const [path, setPath] = useState(args.libraryPath);
    const [slot, setSlot] = useState(args.slot);
    return (
      <div style={{ maxWidth: 320 }}>
        <TokenAdvanced
          {...args}
          libraryPath={path}
          slot={slot}
          onLibraryChange={setPath}
          onSlotChange={setSlot}
        />
      </div>
    );
  },
} satisfies Meta<typeof TokenAdvanced>;
export default meta;
type Story = StoryObj<typeof meta>;

export const DetectedSoftware: Story = {};

/** Opened from "Already installed? Locate it" when nothing was detected. */
export const LocateSoftware: Story = {
  args: { libraries: [], detectedPaths: [], libraryPath: "", locate: true },
};
