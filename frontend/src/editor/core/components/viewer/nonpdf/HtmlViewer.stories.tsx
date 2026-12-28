import type { Meta, StoryObj } from "@storybook/react-vite";
import { HtmlViewer } from "@editor/components/viewer/nonpdf/HtmlViewer";
import { withWorkbenchBar } from "@editor/components/viewer/viewerStoryProviders";

const sampleHtmlFile = new File(
  ["<html><body><h1>Sample document</h1><p>Preview content.</p></body></html>"],
  "sample.html",
  { type: "text/html" },
);

const meta = {
  title: "Viewer/Nonpdf/HtmlViewer",
  component: HtmlViewer,
  parameters: { layout: "fullscreen" },
  decorators: [withWorkbenchBar],
} satisfies Meta<typeof HtmlViewer>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    file: sampleHtmlFile,
  },
};
