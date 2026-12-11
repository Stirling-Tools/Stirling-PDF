import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { BookmarkSidebar } from "@editor/components/viewer/BookmarkSidebar";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";
import {
  PdfZoomMode,
  type PdfBookmarkObject,
  type PdfLinkTarget,
} from "@embedpdf/models";

const toPage = (pageIndex: number): PdfLinkTarget => ({
  type: "destination",
  destination: { pageIndex, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
});

const bookmarks: PdfBookmarkObject[] = [
  { title: "Introduction", target: toPage(0) },
  {
    title: "Site plan",
    target: toPage(3),
    children: [
      { title: "Ground floor", target: toPage(4) },
      { title: "First floor", target: toPage(5) },
    ],
  },
  { title: "Appendix" },
];

const fetchBookmarks = fn(async () => bookmarks);
const setLocalBookmarks = fn();
const scrollToPage = fn();

const meta = {
  title: "Viewer/BookmarkSidebar",
  component: BookmarkSidebar,
  parameters: { layout: "fullscreen" },
  args: { visible: true, documentCacheKey: "story-doc" },
} satisfies Meta<typeof BookmarkSidebar>;
export default meta;

type Story = StoryObj<typeof meta>;

export const WithBookmarks: Story = {
  decorators: [
    (Story) => (
      <ViewerStoryProviders
        doc={{
          bookmarks,
          api: {
            bookmark: { fetchBookmarks, setLocalBookmarks },
            scroll: { scrollToPage },
          },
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
    const sitePlan = await canvas.findByRole("button", { name: /Site plan/ });
    await expect(fetchBookmarks).toHaveBeenCalled();
    await waitFor(() =>
      expect(setLocalBookmarks).toHaveBeenLastCalledWith(bookmarks, null),
    );
    await expect(sitePlan).toHaveTextContent("Page 4");
    // A bookmark with no target is listed but leads nowhere.
    await expect(canvas.getByText("Appendix")).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: /Appendix/ }),
    ).not.toBeInTheDocument();

    await userEvent.click(sitePlan);
    await expect(scrollToPage).toHaveBeenLastCalledWith({
      pageNumber: 4,
      behavior: "smooth",
    });
    await userEvent.click(canvas.getByRole("button", { name: /Ground floor/ }));
    await expect(scrollToPage).toHaveBeenLastCalledWith({
      pageNumber: 5,
      behavior: "smooth",
    });

    scrollToPage.mockClear();
    await userEvent.click(canvas.getByRole("button", { name: "Collapse" }));
    await expect(canvas.queryByText("Ground floor")).not.toBeInTheDocument();
    await expect(scrollToPage).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Expand" }));
    await expect(canvas.getByText("Ground floor")).toBeInTheDocument();

    await userEvent.type(
      canvas.getByPlaceholderText("Search bookmarks"),
      "first",
    );
    await expect(canvas.getByText("First floor")).toBeInTheDocument();
    await expect(canvas.queryByText("Introduction")).not.toBeInTheDocument();
    await expect(canvas.queryByText("Appendix")).not.toBeInTheDocument();
  },
};

export const Empty: Story = {
  decorators: [
    (Story) => (
      <ViewerStoryProviders doc={{ bookmarks: [] }}>
        <div style={{ height: "40rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("No bookmarks in this document"),
    ).toBeVisible();
  },
};

/** The engine's "not open yet" error is retried quietly; any other is shown with Retry. */
export const LoadFails: Story = {
  args: { documentCacheKey: "story-doc-failing" },
  decorators: [
    (Story) => {
      let calls = 0;
      const failingFetch = async () => {
        calls += 1;
        if (calls === 1) throw new Error("Document is not open");
        if (calls === 2) throw new Error("Bookmarks could not be read");
        return bookmarks;
      };
      return (
        <ViewerStoryProviders
          doc={{
            bookmarks,
            api: { bookmark: { fetchBookmarks: failingFetch } },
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
      await canvas.findByText("Bookmarks could not be read"),
    ).toBeVisible();
    await expect(canvas.queryByText("Document is not open")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(
      await canvas.findByRole("button", { name: /Site plan/ }),
    ).toBeVisible();
  },
};
