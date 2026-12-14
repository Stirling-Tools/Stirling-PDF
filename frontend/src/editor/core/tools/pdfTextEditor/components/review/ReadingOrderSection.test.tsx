import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReadingOrderSection } from "@editor/tools/pdfTextEditor/components/review/ReadingOrderSection";
import type {
  ReadingOrderControl,
  ReadingOrderRow,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";

function row(key: string, text: string, movable = true): ReadingOrderRow {
  return {
    key,
    role: "P",
    type: "P",
    mcids: [Number(key)],
    movable,
    text,
    target: { kind: "text", id: `run-${key}` },
  };
}

function renderSection(control: Partial<ReadingOrderControl> = {}) {
  const full: ReadingOrderControl = {
    pageIndex: 0,
    rows: [row("1", "First"), row("2", "Second"), row("3", "Third", false)],
    selectedKey: null,
    canOrderByLayout: true,
    move: vi.fn(),
    orderByLayout: vi.fn(),
    select: vi.fn(),
    ...control,
  };
  render(
    <MantineProvider env="test">
      <ReadingOrderSection control={full} />
    </MantineProvider>,
  );
  return full;
}

const rows = () => screen.getAllByTestId("pdf-editor-reading-order-row");

describe("ReadingOrderSection", () => {
  it("lists the units in reading order, numbered", () => {
    renderSection();
    expect(rows().map((r) => r.textContent)).toEqual([
      "1PFirst",
      "2PSecond",
      "3PThird",
    ]);
  });

  it("moves a unit with its arrows, never past either end or when it cannot move", () => {
    const control = renderSection();
    const [first, second, third] = rows();
    const earlier = (r: HTMLElement) =>
      within(r).getByTestId("pdf-editor-reading-order-earlier");
    const later = (r: HTMLElement) =>
      within(r).getByTestId("pdf-editor-reading-order-later");
    expect(earlier(first)).toBeDisabled();
    expect(later(third)).toBeDisabled();
    expect(earlier(third)).toBeDisabled();
    fireEvent.click(later(first));
    fireEvent.click(earlier(second));
    expect(control.move).toHaveBeenNthCalledWith(1, 0, 1);
    expect(control.move).toHaveBeenNthCalledWith(2, 1, 0);
  });

  it("selects a unit on the page from its row", () => {
    const control = renderSection();
    fireEvent.click(within(rows()[1]).getByText("Second"));
    expect(control.select).toHaveBeenCalledWith(control.rows[1]);
  });

  it("offers the layout's order only when it differs", () => {
    const control = renderSection();
    fireEvent.click(screen.getByTestId("pdf-editor-reading-order-layout"));
    expect(control.orderByLayout).toHaveBeenCalled();
  });

  it("says so when nothing on the page is tagged", () => {
    renderSection({ rows: [], canOrderByLayout: false });
    expect(
      screen.getByTestId("pdf-editor-reading-order-none"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("pdf-editor-reading-order-layout"),
    ).toBeDisabled();
  });
});
