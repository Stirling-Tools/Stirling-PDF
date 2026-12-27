import type { StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  knownA11yIssues,
  onViewer,
  toolPanelMeta,
} from "@editor/components/tools/toolPanelStory/toolPanelMeta";
import {
  bodyOf,
  clickPage,
  dragOnPage,
  findPageElement,
  openMenu,
  openTooltip,
  type PlayContext,
  STAGE_TIMEOUT,
  uploadToPanel,
  waitForPanelText,
} from "@editor/components/tools/toolPanelStory/toolPanelStoryPlay";

const meta = {
  title: "Tools/Annotate/Panel",
  ...toolPanelMeta("annotate"),
};
export default meta;

type Story = StoryObj<typeof meta>;

async function chooseAddImage(context: PlayContext) {
  const panel = await waitForPanelText(context, "Notes & Stamps");
  await userEvent.click(panel.getByRole("button", { name: "Add Image" }));
  await panel.findByText("Stamp Settings", undefined, STAGE_TIMEOUT);
  return panel;
}

export const Panel: Story = {};

export const AddImageStamp: Story = {
  play: chooseAddImage,
};

export const AddImageStampUploaded: Story = {
  play: async (context) => {
    await chooseAddImage(context);
    const panel = await uploadToPanel(context, "sample.png");
    await panel.findByAltText("Stamp preview", undefined, STAGE_TIMEOUT);
  },
};

export const MoreActionsMenu: Story = {
  // The open menu holds a focusable div that is not a menuitem.
  parameters: knownA11yIssues("aria-required-children"),
  play: async (context) => {
    await openMenu(context, "More actions");
  },
};

export const ClearAllAnnotationsDialog: Story = {
  // The open menu holds a focusable div that is not a menuitem.
  parameters: knownA11yIssues("aria-required-children"),
  play: async (context) => {
    const menu = await openMenu(context, "More actions");
    await userEvent.click(
      within(menu).getByRole("menuitem", { name: "Clear all annotations" }),
    );
    await bodyOf(context).findByRole(
      "dialog",
      { name: "Clear all annotations?" },
      STAGE_TIMEOUT,
    );
  },
};

export const SelectAndEditTooltip: Story = {
  play: openTooltip({ info: "Select and Edit" }),
};

export const UndoTooltip: Story = {
  play: openTooltip({ info: "Undo" }),
};

export const RedoTooltip: Story = {
  play: openTooltip({ info: "Redo" }),
};

export const MoreActionsTooltip: Story = {
  play: openTooltip({ info: "More actions" }),
};

/** Picks a tool with the mouse, which opens its style flyout. */
function openStyle(tool: string) {
  return async (context: PlayContext) => {
    const panel = await waitForPanelText(context, "Shapes");
    const button = panel.getByRole("button", { name: tool });
    button.scrollIntoView({ block: "center" });
    await waitFor(() => expect(button).toBeEnabled(), STAGE_TIMEOUT);
    await userEvent.click(button);
    return bodyOf(context).findByRole(
      "dialog",
      { name: `${tool} style` },
      STAGE_TIMEOUT,
    );
  };
}

export const HighlightStyle: Story = {
  play: openStyle("Highlight"),
};

export const UnderlineStyle: Story = {
  play: openStyle("Underline"),
};

export const StrikeoutStyle: Story = {
  play: openStyle("Strikeout"),
};

export const SquigglyStyle: Story = {
  play: openStyle("Squiggly"),
};

export const PenStyle: Story = {
  play: openStyle("Pen"),
};

export const FreehandHighlighterStyle: Story = {
  play: openStyle("Freehand Highlighter"),
};

export const SquareStyle: Story = {
  play: openStyle("Square"),
};

export const CircleStyle: Story = {
  play: openStyle("Circle"),
};

export const LineStyle: Story = {
  play: openStyle("Line"),
};

export const ArrowStyle: Story = {
  play: openStyle("Arrow"),
};

export const PolylineStyle: Story = {
  play: openStyle("Polyline"),
};

export const PolygonStyle: Story = {
  play: openStyle("Polygon"),
};

export const CustomColor: Story = {
  play: async (context) => {
    const flyout = await openStyle("Pen")(context);
    await userEvent.click(
      within(flyout).getByRole("button", { name: "Custom color" }),
    );
    await within(flyout).findByRole("slider", { name: "Hue" });
  },
};

export const CommentTooltip: Story = {
  play: openTooltip({ info: "Comment" }),
};

export const InsertTextTooltip: Story = {
  play: openTooltip({ info: "Insert Text" }),
};

export const ReplaceTextTooltip: Story = {
  play: openTooltip({ info: "Replace Text" }),
};

export const TextBoxStyle: Story = {
  play: openStyle("Text box"),
};

export const NoteStyle: Story = {
  play: openStyle("Note"),
};

export const AddImageTooltip: Story = {
  play: openTooltip({ info: "Add Image" }),
};

async function pickTool(context: PlayContext, tool: string) {
  const panel = await waitForPanelText(context, "Shapes");
  const button = panel.getByRole("button", { name: tool });
  await waitFor(() => expect(button).toBeEnabled(), STAGE_TIMEOUT);
  await userEvent.click(button);
  return panel;
}

export const MultiClickShapeHint: Story = {
  ...onViewer(),
  play: async (context) => {
    await pickTool(context, "Polyline");
    await clickPage(context, { x: 0.5, y: 0.5 });
    await within(await findPageElement(context)).findByText(
      "Double-click or press Enter to finish",
      undefined,
      STAGE_TIMEOUT,
    );
  },
};

export const SaveChangesEnabled: Story = {
  ...onViewer(),
  play: async (context) => {
    const panel = await pickTool(context, "Square");
    await dragOnPage(context, { x: 0.3, y: 0.3 }, { x: 0.6, y: 0.5 });
    const save = panel.getByRole("button", { name: "Save Changes" });
    await waitFor(() => expect(save).toBeEnabled(), STAGE_TIMEOUT);
  },
};

export const AnnotationsHidden: Story = {
  ...onViewer(),
  play: async (context) => {
    const panel = await waitForPanelText(context, "Shapes");
    const toggle = await within(context.canvasElement).findByRole(
      "button",
      { name: "Toggle Annotations Visibility" },
      STAGE_TIMEOUT,
    );
    await waitFor(() => expect(toggle).toBeEnabled(), STAGE_TIMEOUT);
    await userEvent.click(toggle);
    await waitFor(() =>
      expect(panel.getByRole("button", { name: "Square" })).toBeDisabled(),
    );
  },
};
