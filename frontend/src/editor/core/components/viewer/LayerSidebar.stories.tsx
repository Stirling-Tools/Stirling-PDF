import type { Meta, StoryObj } from "@storybook/react-vite";
import { PDFDocument, PDFName, PDFString, type PDFRef } from "@cantoo/pdf-lib";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { LayerSidebar } from "@editor/components/viewer/LayerSidebar";
import { ViewerStoryProviders } from "@editor/components/viewer/viewerStoryProviders";

const onApplyLayers = fn(async () => {});

/** A one-page PDF with three layers, the last switched off by default. */
async function layeredPdf(): Promise<Blob> {
  const doc = await PDFDocument.create();
  doc.addPage();
  const layer = (name: string): PDFRef =>
    doc.context.register(
      doc.context.obj({ Type: "OCG", Name: PDFString.of(name) }),
    );
  const layers = ["Base plan", "Furniture", "Dimensions"].map(layer);
  doc.catalog.set(
    PDFName.of("OCProperties"),
    doc.context.obj({
      OCGs: layers,
      D: { Order: layers, ON: layers.slice(0, 2), OFF: [layers[2]] },
    }),
  );
  const bytes = await doc.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

async function blankPdf(): Promise<Blob> {
  const doc = await PDFDocument.create();
  doc.addPage();
  const bytes = await doc.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

/**
 * Gives the sidebar `pdf` and records when it has finished reading the layers.
 * The read opens the file in a fresh pdf.js worker, which takes seconds while
 * other stories share the browser, so plays await it rather than a findBy
 * deadline.
 */
function withDocument(
  pdf: () => Promise<Blob>,
): Pick<Story, "loaders" | "render"> {
  return {
    loaders: [
      async () => {
        let onRead!: () => void;
        const read = new Promise<void>((resolve) => {
          onRead = resolve;
        });
        return { file: await pdf(), read, onRead };
      },
    ],
    render: (args, { loaded }) => (
      <LayerSidebar
        {...args}
        file={loaded.file as Blob}
        onLayersDetected={loaded.onRead as () => void}
      />
    ),
  };
}

async function canvasOnceRead({
  canvasElement,
  loaded,
}: {
  canvasElement: HTMLElement;
  loaded: Record<string, unknown>;
}) {
  await (loaded.read as Promise<void>);
  return within(canvasElement);
}

const meta = {
  title: "Viewer/LayerSidebar",
  component: LayerSidebar,
  parameters: { layout: "fullscreen" },
  args: {
    visible: true,
    documentCacheKey: "story-doc",
    onApplyLayers,
  },
  decorators: [
    (Story) => (
      <ViewerStoryProviders>
        <div style={{ height: "40rem" }}>
          <Story />
        </div>
      </ViewerStoryProviders>
    ),
  ],
} satisfies Meta<typeof LayerSidebar>;
export default meta;

type Story = StoryObj<typeof meta>;

export const WithLayers: Story = {
  ...withDocument(layeredPdf),
  play: async (context) => {
    const canvas = await canvasOnceRead(context);
    const furniture = await canvas.findByRole("checkbox", {
      name: "Furniture",
    });
    const dimensions = canvas.getByRole("checkbox", { name: "Dimensions" });
    await expect(
      canvas.getByRole("checkbox", { name: "Base plan" }),
    ).toBeChecked();
    await expect(furniture).toBeChecked();
    await expect(dimensions).not.toBeChecked();

    onApplyLayers.mockClear();
    await userEvent.click(dimensions);
    await expect(dimensions).toBeChecked();
    // Changes are applied to the document after a short pause.
    await waitFor(() => expect(onApplyLayers).toHaveBeenCalledTimes(1));

    await userEvent.click(canvas.getByText("Furniture"));
    await expect(furniture).not.toBeChecked();

    const showAll = canvas.getByRole("button", { name: "Show all layers" });
    await waitFor(() => expect(showAll).toBeEnabled());
    await userEvent.click(showAll);
    for (const box of canvas.getAllByRole("checkbox")) {
      await expect(box).toBeChecked();
    }
    const hideAll = canvas.getByRole("button", { name: "Hide all layers" });
    await waitFor(() => expect(hideAll).toBeEnabled());
    await userEvent.click(hideAll);
    for (const box of canvas.getAllByRole("checkbox")) {
      await expect(box).not.toBeChecked();
    }
  },
};

/** Layers can be seen but not changed. */
export const ReadOnly: Story = {
  ...WithLayers,
  args: { readOnly: true },
  play: async (context) => {
    const canvas = await canvasOnceRead(context);
    const furniture = await canvas.findByRole("checkbox", {
      name: "Furniture",
    });
    for (const box of canvas.getAllByRole("checkbox")) {
      await expect(box).toBeDisabled();
    }
    await expect(
      canvas.getByRole("button", { name: "Show all layers" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("button", { name: "Hide all layers" }),
    ).toBeDisabled();

    await userEvent.click(canvas.getByText("Furniture"));
    await expect(furniture).toBeChecked();
  },
};

/** A document without layers says so. */
export const NoLayers: Story = {
  ...withDocument(blankPdf),
  play: async (context) => {
    const canvas = await canvasOnceRead(context);
    await expect(
      await canvas.findByText("This document has no layers."),
    ).toBeVisible();
  },
};
