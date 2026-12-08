import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import {
  DeleteButton,
  EditTextButton,
  AttachCommentButton,
  CommentButton,
  LinkButton,
} from "@editor/components/viewer/AnnotationMenuButtons";

// This module has no single default-exported component -- it's a set of small
// action-icon buttons shared by the annotation menu. Document each separately.
const meta: Meta = {
  title: "Viewer/AnnotationMenuButtons",
  parameters: { layout: "centered" },
};
export default meta;
type Story = StoryObj;

const onDelete = fn();
const onEdit = fn();
const onView = fn();
const onAdd = fn();
const onClick = fn();
const onGoToLink = fn();
const onAddLink = fn();

export const Delete: Story = {
  render: () => <DeleteButton onDelete={onDelete} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Delete" }),
    );
    await expect(onDelete).toHaveBeenCalledOnce();
  },
};

export const EditText: Story = {
  render: () => <EditTextButton onEdit={onEdit} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Edit" }),
    );
    await expect(onEdit).toHaveBeenCalledOnce();
  },
};

export const AttachCommentAdd: Story = {
  render: () => (
    <AttachCommentButton isInSidebar={false} onView={onView} onAdd={onAdd} />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Add comment" }),
    );
    await expect(onAdd).toHaveBeenCalledOnce();
    await expect(onView).not.toHaveBeenCalled();
  },
};

export const AttachCommentView: Story = {
  render: () => (
    <AttachCommentButton isInSidebar={true} onView={onView} onAdd={onAdd} />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "View comment" }),
    );
    await expect(onView).toHaveBeenCalledOnce();
    await expect(onAdd).not.toHaveBeenCalled();
  },
};

export const CommentEmpty: Story = {
  render: () => <CommentButton hasContent={false} onClick={onClick} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Add comment" }),
    );
    await expect(onClick).toHaveBeenCalledOnce();
  },
};

export const CommentWithContent: Story = {
  render: () => <CommentButton hasContent={true} onClick={onClick} />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: "View comment" }),
    ).toBeVisible();
  },
};

export const LinkAdd: Story = {
  render: () => (
    <LinkButton
      firstLinkTarget={null}
      onGoToLink={onGoToLink}
      onAddLink={onAddLink}
    />
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Add link" }),
    );
    // The popover is portalled to the document body.
    const popover = within(await body.findByRole("dialog"));
    const url = popover.getByPlaceholderText("https://...");
    const submit = popover.getByRole("button", { name: "Add link" });
    await expect(submit).toBeDisabled();
    await userEvent.type(url, "https://example.com");
    await userEvent.click(submit);
    await expect(onAddLink).toHaveBeenCalledOnce();
    await expect(onAddLink).toHaveBeenCalledWith("https://example.com");
    await expect(onGoToLink).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(body.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  },
};

export const LinkGoTo: Story = {
  render: () => (
    <LinkButton
      firstLinkTarget={{ type: "uri", uri: "https://example.com" }}
      onGoToLink={onGoToLink}
      onAddLink={onAddLink}
    />
  ),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Go to link" }),
    );
    await expect(onGoToLink).toHaveBeenCalledOnce();
  },
};
