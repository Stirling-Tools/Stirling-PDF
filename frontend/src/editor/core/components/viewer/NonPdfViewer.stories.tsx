import type { Meta, StoryObj } from "@storybook/react-vite";
import { NonPdfViewer } from "@editor/components/viewer/NonPdfViewer";
import { withWorkbenchBar } from "@editor/components/viewer/viewerStoryProviders";

function makeFile(name: string, type: string, contents: string): File {
  return new File([contents], name, { type });
}

const meta = {
  title: "Viewer/NonPdfViewer",
  component: NonPdfViewer,
  parameters: { layout: "fullscreen" },
  decorators: [withWorkbenchBar],
} satisfies Meta<typeof NonPdfViewer>;
export default meta;

type Story = StoryObj<typeof meta>;

/** CSV preview: a sortable grid with find. */
export const Csv: Story = {
  args: {
    file: makeFile(
      "invoice.csv",
      "text/csv",
      "Item,Qty,Price\nWidget,3,9.99\nGadget,1,19.99\n",
    ),
  },
};

/** JSON preview: a collapsible tree, with formatted and source text. */
export const Json: Story = {
  args: {
    file: makeFile(
      "config.json",
      "application/json",
      JSON.stringify({ name: "Stirling PDF", version: 1 }, null, 2),
    ),
  },
};

/** XML preview: re-indented, with the file's own text one click away. */
export const Xml: Story = {
  args: {
    file: makeFile(
      "invoice.xml",
      "application/xml",
      '<invoice id="7"><item qty="3">Widget</item><total>29.97</total></invoice>',
    ),
  },
};

/** A file whose contents do not match its extension. */
export const Damaged: Story = {
  args: {
    file: makeFile("archive.zip", "application/zip", "not really a zip"),
  },
};

/** Unsupported file type: falls back to the "Preview not available" state. */
export const Unsupported: Story = {
  args: {
    file: makeFile("firmware.bin", "application/octet-stream", "binary-ish"),
  },
};
