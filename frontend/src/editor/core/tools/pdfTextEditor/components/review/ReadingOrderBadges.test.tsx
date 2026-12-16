// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReadingOrderBadges } from "@editor/tools/pdfTextEditor/components/review/ReadingOrderBadges";
import type { EditorDocument } from "@editor/tools/pdfTextEditor/model/EditorDocument";
import { DisplayTransform } from "@editor/tools/pdfTextEditor/model/DisplayTransform";
import type { ReadingUnit } from "@editor/tools/pdfTextEditor/model/readingOrder";
import { reviewMode } from "@editor/tools/pdfTextEditor/store/reviewMode";
import { reviewPanelSlot } from "@editor/tools/pdfTextEditor/store/reviewPanelSlot";
import type {
  PageSnapshot,
  TextRunSnapshot,
} from "@editor/tools/pdfTextEditor/types";

const unit = (key: string, mcid: number): ReadingUnit => ({
  key,
  mcids: [mcid],
  widgets: [],
  movable: true,
  role: "P",
  type: "P",
});

const run = (id: string, mcid: number, x: number, y: number) =>
  ({
    id,
    mcid,
    text: id,
    bounds: { x, y, width: 50, height: 10 },
  }) as TextRunSnapshot;

const page = {
  pageIndex: 0,
  width: 600,
  height: 800,
  runs: [run("first", 1, 100, 700), run("second", 2, 300, 500)],
  images: [],
  shapes: [],
} as unknown as PageSnapshot;

const document = {
  readingOrder: () => [unit("b", 2), unit("a", 1)],
} as unknown as EditorDocument;

function renderBadges(shown = page, doc = document) {
  render(
    <div style={{ position: "relative" }}>
      <ReadingOrderBadges
        document={doc}
        page={shown}
        transform={DisplayTransform.identity(600, 800)}
        scale={2}
      />
    </div>,
  );
  return screen.queryAllByTestId("pdf-editor-reading-order-badge");
}

describe("ReadingOrderBadges", () => {
  afterEach(() => {
    act(() => {
      reviewMode.set({ reviewing: false, editingReadingOrder: false });
      reviewPanelSlot.attach(null);
    });
  });

  it("numbers each unit at the top-left corner of its content", () => {
    reviewMode.set({ reviewing: true, editingReadingOrder: true });
    reviewPanelSlot.attach(window.document.createElement("div"));
    const badges = renderBadges();
    expect(badges.map((badge) => badge.textContent)).toEqual(["1", "2"]);
    expect(badges[0]).toHaveStyle({ left: "600px", top: "580px" });
    expect(badges[1]).toHaveStyle({ left: "200px", top: "180px" });
  });

  it("numbers a form field at the top-left corner of its widget", () => {
    reviewMode.set({ reviewing: true, editingReadingOrder: true });
    reviewPanelSlot.attach(window.document.createElement("div"));
    const field: ReadingUnit = { ...unit("field", 0), mcids: [], widgets: [3] };
    const badges = renderBadges(
      {
        ...page,
        annotations: [
          {
            id: "widget-3",
            kind: "widget",
            index: 3,
            rect: { x: 100, y: 400, width: 100, height: 20 },
          },
        ],
      },
      { readingOrder: () => [field] } as unknown as EditorDocument,
    );
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveStyle({ left: "200px", top: "760px" });
  });

  it("shows nothing while the panel that lists the order is closed", () => {
    reviewMode.set({ reviewing: true, editingReadingOrder: true });
    expect(renderBadges()).toEqual([]);
  });

  it("shows nothing while the panel shows something other than the order", () => {
    reviewMode.set({ reviewing: true });
    reviewPanelSlot.attach(window.document.createElement("div"));
    expect(renderBadges()).toEqual([]);
  });
});
