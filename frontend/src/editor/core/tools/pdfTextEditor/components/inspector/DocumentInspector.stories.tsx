import { useMemo } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { Box } from "@mantine/core";
import { DocumentInspector } from "@editor/tools/pdfTextEditor/components/inspector/DocumentInspector";
import { storyStore } from "@editor/tools/pdfTextEditor/components/editorStorySupport";
import type { PageSnapshot } from "@editor/tools/pdfTextEditor/types";

/**
 * A page's worth of runs in standard, embedded and subset fonts, bold faces
 * among them, the first `locked` of them locked.
 */
function storyPages(locked: number): PageSnapshot[] {
  const fonts = [
    { fontId: "base14:Helvetica", subset: false },
    { fontId: "base14:Helvetica-Bold", subset: false },
    { fontId: "base14:Times-Roman", subset: false },
    { fontId: "pdf:1:DejaVuSans", subset: false },
    { fontId: "pdf:2:DejaVuSans-Bold", subset: false },
    { fontId: "pdf:3:ABCDEF+Caladea", subset: true },
    { fontId: "pdf:4:GHIJKL+Carlito-Bold", subset: true },
  ];
  const runs = Array.from({ length: 28 }, (_, i) => {
    const font = fonts[i % fonts.length];
    return {
      id: `r${i}`,
      pageIndex: 0,
      text: `Line ${i + 1}`,
      fontId: font.fontId,
      fontSubset: font.subset,
      fontSize: 12,
      fill: { r: 0, g: 0, b: 0, a: 1 },
      locked: i < locked,
    };
  });
  return [
    {
      pageIndex: 0,
      width: 595,
      height: 842,
      dirty: false,
      revision: 0,
      runs,
      images: [],
      shapes: [],
    } as unknown as PageSnapshot,
  ];
}

/**
 * The text editor panel's document section: rulers, locked items, and
 * behind Advanced the fonts in use and how text is read.
 */
function DocumentPanelDemo({ locked = 0 }: { locked?: number }) {
  const store = useMemo(() => storyStore(), []);
  const pages = useMemo(() => storyPages(locked), [locked]);
  return (
    <Box
      w={296}
      style={{
        border: "1px solid var(--c-border-subtle)",
        background: "var(--c-bg-raised)",
      }}
    >
      <DocumentInspector
        store={store}
        pages={pages}
        groupingMode="auto"
        widthMode="grow"
        showRulers={false}
        onSetGroupingMode={() => {}}
        onSetWidthMode={() => {}}
        onSetShowRulers={() => {}}
      />
    </Box>
  );
}

const meta: Meta<typeof DocumentPanelDemo> = {
  title: "Text editor/Document panel",
  component: DocumentPanelDemo,
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj<typeof meta>;

/** Rulers in plain sight; fonts and how text is read behind Advanced. */
export const Default: Story = {};

/** Advanced: each font with its tag and how often it is used. */
export const AdvancedOpen: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Advanced" }),
    );
  },
};

/** A count of locked items, and a way to unlock them all. */
export const LockedItems: Story = { args: { locked: 3 } };
