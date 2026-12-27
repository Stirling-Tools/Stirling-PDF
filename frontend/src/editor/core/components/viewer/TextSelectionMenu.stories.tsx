import type { Meta, StoryObj } from "@storybook/react-vite";
import type { SelectionSelectionMenuProps } from "@embedpdf/plugin-selection/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { TextSelectionMenu } from "@editor/components/viewer/TextSelectionMenu";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";

function baseProps(
  overrides: Partial<SelectionSelectionMenuProps> = {},
): SelectionSelectionMenuProps {
  return {
    rect: { origin: { x: 0, y: 0 }, size: { width: 120, height: 20 } },
    menuWrapperProps: { style: {}, ref: () => {} },
    selected: true,
    placement: { suggestTop: true },
    context: { type: "selection", pageIndex: 0 },
    ...overrides,
  };
}

const copyToClipboard = fn(async () => true);

// The menu is given its document directly: outside a live EmbedPDF session
// there is no active document, and with none the menu renders nothing. Copy
// goes through the viewer's selection bridge; the markup actions act on
// EmbedPDF's own selection plugin, which is absent here.
const meta = {
  title: "Viewer/TextSelectionMenu",
  component: TextSelectionMenu,
  parameters: { layout: "centered" },
  args: { documentId: "story-doc", canCopy: true },
  decorators: [
    (Story) => (
      <ViewerStoryProviders doc={{ api: { selection: { copyToClipboard } } }}>
        <div style={{ paddingTop: "6rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
} satisfies Meta<typeof TextSelectionMenu>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: baseProps(),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    // The menu is portalled to the document body, outside the story canvas.
    await expect(
      await body.findByRole("button", { name: "Highlight" }),
    ).toBeVisible();
    await expect(body.getByRole("button", { name: "Strikeout" })).toBeVisible();
    await userEvent.click(body.getByRole("button", { name: "Copy" }));
    await expect(copyToClipboard).toHaveBeenCalledOnce();
  },
};

export const BelowSelection: Story = {
  args: baseProps({ placement: { suggestTop: false } }),
};

export const NotSelected: Story = {
  args: baseProps({ selected: false }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.queryByRole("button", { name: "Copy" }),
    ).not.toBeInTheDocument();
  },
};

/** The PDF's permissions forbid copying. */
export const CopyRestricted: Story = {
  args: { ...baseProps(), canCopy: false },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const copy = await body.findByRole("button", { name: "Copy" });
    await expect(copy).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(copy);
    await expect(copyToClipboard).not.toHaveBeenCalled();
  },
};

/** A read-only document offers copying and nothing that edits it. */
export const ReadOnly: Story = {
  args: { ...baseProps(), readOnly: true },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("button", { name: "Copy" }),
    ).toBeVisible();
    await expect(
      body.queryByRole("button", { name: "Highlight" }),
    ).not.toBeInTheDocument();
  },
};
