import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactElement } from "react";
import { NonPdfViewer } from "@editor/components/viewer/NonPdfViewer";
import { PreferencesProvider } from "@editor/contexts/PreferencesContext";
import { ToolRegistryProvider } from "@editor/contexts/ToolRegistryProvider";
import { NavigationProvider } from "@editor/contexts/NavigationContext";
import { ToolWorkflowProvider } from "@editor/contexts/ToolWorkflowContext";
import { FileContextProvider } from "@editor/contexts/FileContext";

/**
 * NonPdfViewer reads tool availability (for the "Convert to PDF" action) via
 * ToolWorkflowContext, which depends on the tool registry, preferences, and
 * navigation providers being mounted above it, and selects the file through
 * FileContext before opening Convert.
 */
function withProviders(Story: () => ReactElement) {
  return (
    <PreferencesProvider>
      <ToolRegistryProvider>
        <NavigationProvider>
          <ToolWorkflowProvider>
            <FileContextProvider>
              <Story />
            </FileContextProvider>
          </ToolWorkflowProvider>
        </NavigationProvider>
      </ToolRegistryProvider>
    </PreferencesProvider>
  );
}

function makeFile(name: string, type: string, contents: string): File {
  return new File([contents], name, { type });
}

const meta = {
  title: "Viewer/NonPdfViewer",
  component: NonPdfViewer,
  parameters: { layout: "fullscreen" },
  decorators: [withProviders],
} satisfies Meta<typeof NonPdfViewer>;
export default meta;

type Story = StoryObj<typeof meta>;

/** CSV preview: parsed into a scrollable table. */
export const Csv: Story = {
  args: {
    file: makeFile(
      "invoice.csv",
      "text/csv",
      "Item,Qty,Price\nWidget,3,9.99\nGadget,1,19.99\n",
    ),
  },
};

/** JSON preview: syntax-highlighted / pretty-printed. */
export const Json: Story = {
  args: {
    file: makeFile(
      "config.json",
      "application/json",
      JSON.stringify({ name: "Stirling PDF", version: 1 }, null, 2),
    ),
  },
};

/** Unsupported file type: falls back to the "Preview not available" state. */
export const Unsupported: Story = {
  args: {
    file: makeFile("archive.zip", "application/zip", "binary-ish-content"),
  },
};
