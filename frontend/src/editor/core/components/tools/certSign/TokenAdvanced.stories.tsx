import type { Meta, StoryObj } from "@storybook/react-vite";
import { useArgs } from "storybook/preview-api";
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
    onLibraryCommit: fn(),
    onSlotChange: fn(),
    disabled: false,
  },
  // Controlled through the story's args, so typing and the Controls panel stay in step.
  render: function Render(args) {
    const [, updateArgs] = useArgs<typeof args>();
    return (
      <div style={{ maxWidth: 320 }}>
        <TokenAdvanced
          {...args}
          onLibraryChange={(libraryPath, typed) => {
            args.onLibraryChange(libraryPath, typed);
            updateArgs({ libraryPath });
          }}
          onSlotChange={(slot) => {
            args.onSlotChange(slot);
            updateArgs({ slot });
          }}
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
