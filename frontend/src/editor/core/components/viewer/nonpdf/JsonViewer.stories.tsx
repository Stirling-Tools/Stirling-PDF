import type { Meta, StoryObj } from "@storybook/react-vite";
import { JsonViewer } from "@editor/components/viewer/nonpdf/JsonViewer";
import { withWorkbenchBar } from "@editor/components/viewer/viewerStoryProviders";

function jsonFile(name: string, contents: string) {
  return new File([contents], name, { type: "application/json" });
}

const meta = {
  title: "Viewer/NonPdf/JsonViewer",
  component: JsonViewer,
  parameters: { layout: "fullscreen" },
  decorators: [withWorkbenchBar],
} satisfies Meta<typeof JsonViewer>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    file: jsonFile(
      "config.json",
      JSON.stringify(
        {
          name: "Stirling PDF",
          version: "2.0.0",
          features: ["merge", "split", "compress"],
          settings: { theme: "dark", locale: "en-US" },
        },
        null,
        2,
      ),
    ),
  },
};

export const InvalidJson: Story = {
  args: {
    file: jsonFile("broken.json", "{ this is not valid json "),
  },
};
