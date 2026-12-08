import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ThumbnailSidebar } from "@editor/components/viewer/ThumbnailSidebar";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";

const scrollToPage = fn();

const meta = {
  title: "Viewer/ThumbnailSidebar",
  component: ThumbnailSidebar,
  parameters: { layout: "fullscreen" },
  args: { visible: true, onToggle: fn() },
  decorators: [
    (Story) => (
      <ViewerStoryProviders
        doc={{
          totalPages: 8,
          currentPage: 2,
          api: { scroll: { scrollToPage } },
        }}
      >
        <div style={{ height: "40rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
} satisfies Meta<typeof ThumbnailSidebar>;
export default meta;

type Story = StoryObj<typeof meta>;

/** A narrow strip at the edge; the page in view is marked. */
export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("img", { name: "Page 8 thumbnail" }),
    ).toBeVisible();
    const pages = canvas.getAllByRole("button", { name: /Page \d+$/ });
    await expect(pages).toHaveLength(8);
    await expect(pages[1]).toHaveAttribute("aria-current", "page");
    await expect(pages[0]).not.toHaveAttribute("aria-current");

    await userEvent.click(pages[4]);
    await expect(scrollToPage).toHaveBeenLastCalledWith({
      pageNumber: 5,
      behavior: "smooth",
    });
    pages[6].focus();
    await userEvent.keyboard("{Enter}");
    await expect(scrollToPage).toHaveBeenLastCalledWith({
      pageNumber: 7,
      behavior: "smooth",
    });

    await userEvent.click(
      canvas.getByRole("button", { name: "Close thumbnails sidebar" }),
    );
    await expect(args.onToggle).toHaveBeenCalledOnce();
  },
};

/** Beside an open content panel, which keeps the edge. */
export const BesidePanel: Story = { args: { rightOffsetRem: 15 } };
