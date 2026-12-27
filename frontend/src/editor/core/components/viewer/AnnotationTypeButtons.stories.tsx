import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { AnnotationTypeButtons } from "@editor/components/viewer/AnnotationTypeButtons";

const meta = {
  title: "Viewer/AnnotationTypeButtons",
  component: AnnotationTypeButtons,
  parameters: { layout: "centered" },
} satisfies Meta<typeof AnnotationTypeButtons>;
export default meta;
type Story = StoryObj<typeof meta>;

const baseArgs = {
  annotation: undefined,
  documentId: "doc-1",
  pageIndex: 0,
  annotationId: "annotation-1",
  obj: undefined,
  firstLinkTarget: null,
  hasCommentContent: false,
  isInSidebar: false,
  currentColor: "#000000",
  strokeColor: "#000000",
  fillColor: "#0000ff",
  backgroundColor: "#ffffff",
  textColor: "#000000",
  currentOpacity: 100,
  currentWidth: 2,
  onDelete: fn(),
  onEdit: fn(),
  onColorChange: fn(),
  onOpacityChange: fn(),
  onWidthChange: fn(),
  onPropertiesUpdate: fn(),
  onGoToLink: fn(),
  onAddLink: fn(),
  onAddToSidebar: fn(),
  onViewComment: fn(),
  onCommentColorChange: fn(),
};

export const TextMarkup: Story = {
  args: {
    ...baseArgs,
    annotationType: "textMarkup",
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Change Color" }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Opacity" })).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Width" }),
    ).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "Add comment" }));
    await expect(args.onAddToSidebar).toHaveBeenCalledOnce();
    await userEvent.click(canvas.getByRole("button", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenCalledOnce();
  },
};

export const Ink: Story = {
  args: {
    ...baseArgs,
    annotationType: "ink",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Width" })).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Opacity" }),
    ).not.toBeInTheDocument();
  },
};

export const Comment: Story = {
  args: {
    ...baseArgs,
    annotationType: "comment",
    hasCommentContent: true,
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "View comment" }));
    await expect(args.onViewComment).toHaveBeenCalledOnce();
    await userEvent.click(canvas.getByRole("button", { name: "Edit" }));
    await expect(args.onEdit).toHaveBeenCalledOnce();
    // With no link yet, the link control offers to add one.
    await expect(
      canvas.getByRole("button", { name: "Add link" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Annotation style" }),
    ).toBeVisible();
  },
};

export const Shape: Story = {
  args: {
    ...baseArgs,
    annotationType: "shape",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: "Stroke Color" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Fill Color" }),
    ).toBeVisible();
  },
};
