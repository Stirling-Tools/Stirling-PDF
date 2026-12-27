import type { Meta, StoryObj } from "@storybook/react-vite";
import type { PdfAttachmentObject } from "@embedpdf/models";
import { expect, fn, userEvent, within } from "storybook/test";
import { AttachmentSidebar } from "@editor/components/viewer/AttachmentSidebar";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";

const attachments: PdfAttachmentObject[] = [
  {
    index: 0,
    name: "survey-data.csv",
    description: "",
    mimeType: "text/csv",
    size: 18_432,
    checksum: "a1",
  },
  {
    index: 1,
    name: "elevation.png",
    description: "",
    mimeType: "image/png",
    size: 412_009,
    checksum: "b2",
  },
];

const getAttachments = fn(async () => attachments);
const downloadAttachment = fn();

const meta = {
  title: "Viewer/AttachmentSidebar",
  component: AttachmentSidebar,
  parameters: { layout: "fullscreen" },
  args: { visible: true, documentCacheKey: "story-doc" },
} satisfies Meta<typeof AttachmentSidebar>;
export default meta;

type Story = StoryObj<typeof meta>;

export const WithAttachments: Story = {
  decorators: [
    (Story) => (
      <ViewerStoryProviders
        doc={{
          attachments,
          api: { attachment: { getAttachments, downloadAttachment } },
        }}
      >
        <div style={{ height: "40rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("survey-data.csv"),
    ).toBeInTheDocument();
    await expect(getAttachments).toHaveBeenCalled();
    await expect(canvas.getByText("18 KB")).toBeInTheDocument();
    await expect(canvas.getByText("402.4 KB")).toBeInTheDocument();

    const downloads = canvas.getAllByRole("button", {
      name: "Download attachment",
    });
    await userEvent.click(downloads[1]);
    await expect(downloadAttachment).toHaveBeenLastCalledWith(attachments[1]);
    await userEvent.click(canvas.getByText("survey-data.csv"));
    await expect(downloadAttachment).toHaveBeenLastCalledWith(attachments[0]);

    await userEvent.type(
      canvas.getByPlaceholderText("Search attachments"),
      "png",
    );
    await expect(canvas.getByText("elevation.png")).toBeInTheDocument();
    await expect(canvas.queryByText("survey-data.csv")).not.toBeInTheDocument();
  },
};

export const Empty: Story = {
  decorators: [
    (Story) => (
      <ViewerStoryProviders doc={{ attachments: [] }}>
        <div style={{ height: "40rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("No attachments in this document"),
    ).toBeVisible();
  },
};

/** The engine's "not open yet" error is retried quietly; any other is shown with Retry. */
export const LoadFails: Story = {
  args: { documentCacheKey: "story-doc-failing" },
  decorators: [
    (Story) => {
      let calls = 0;
      const failingGet = async () => {
        calls += 1;
        if (calls === 1) throw new Error("Document is not open");
        if (calls === 2) throw new Error("Attachments could not be read");
        return attachments;
      };
      return (
        <ViewerStoryProviders
          doc={{
            attachments,
            api: { attachment: { getAttachments: failingGet } },
          }}
        >
          <div style={{ height: "40rem" }}>
            <Story />
          </div>
        </ViewerStoryProviders>
      );
    },
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Attachments could not be read"),
    ).toBeVisible();
    await expect(canvas.queryByText("Document is not open")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(
      await canvas.findByText("survey-data.csv"),
    ).toBeInTheDocument();
  },
};
