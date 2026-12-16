// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReadingOrderView } from "@editor/tools/pdfTextEditor/components/review/ReadingOrderView";
import type {
  ReadingOrderControl,
  ReadingOrderPage,
  ReadingOrderRow,
} from "@editor/tools/pdfTextEditor/hooks/useReadingOrder";

// The shared mock returns the key alone; the move buttons' names are checked
// by what they interpolate.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { position?: number; text?: string }) =>
      typeof options === "object" && options.text !== undefined
        ? `${key} ${options.position} ${options.text}`
        : key,
  }),
}));

function row(key: string, text: string, movable = true): ReadingOrderRow {
  return {
    key,
    role: "P",
    type: "P",
    mcids: [Number(key)],
    widgets: [],
    movable,
    text,
    target: { kind: "text", id: `run-${key}` },
  };
}

const OPEN_PAGE: ReadingOrderPage = {
  pageIndex: 0,
  open: true,
  rows: [row("1", "First"), row("2", "Second"), row("3", "Third", false)],
  canOrderByLayout: true,
};

const CLOSED_PAGE: ReadingOrderPage = {
  pageIndex: 1,
  open: false,
  rows: null,
  canOrderByLayout: true,
};

function renderView(
  control: Partial<ReadingOrderControl> | null = {},
  onBack = vi.fn(),
) {
  const full: ReadingOrderControl | null = control && {
    pages: [OPEN_PAGE, CLOSED_PAGE],
    selectedKey: null,
    busy: false,
    toggle: vi.fn(),
    move: vi.fn(),
    orderByLayout: vi.fn(),
    orderAllByLayout: vi.fn(),
    select: vi.fn(),
    ...control,
  };
  render(
    <MantineProvider env="test">
      <ReadingOrderView control={full} onBack={onBack} />
    </MantineProvider>,
  );
  return { control: full!, onBack };
}

const rows = () => screen.getAllByTestId("pdf-editor-reading-order-row");
const pages = () => screen.getAllByTestId("pdf-editor-reading-order-page");

describe("ReadingOrderView", () => {
  it("lists every page, numbering the units of each open one", () => {
    renderView();
    expect(pages()).toHaveLength(2);
    expect(rows().map((r) => r.textContent)).toEqual([
      "1First",
      "2Second",
      "3Third",
    ]);
    expect(
      within(pages()[1]).queryByTestId("pdf-editor-reading-order-row"),
    ).toBeNull();
  });

  it("opens and closes a page from its header", () => {
    const { control } = renderView();
    const toggle = within(pages()[1]).getByRole("button", {
      name: "pdfTextEditor.review.readingOrder.page",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(control.toggle).toHaveBeenCalledWith(1);
  });

  it("moves a unit with its arrows, never past either end or a unit that cannot move", () => {
    const { control } = renderView();
    const [first, second, third] = rows();
    const earlier = (r: HTMLElement) =>
      within(r).getByTestId("pdf-editor-reading-order-earlier");
    const later = (r: HTMLElement) =>
      within(r).getByTestId("pdf-editor-reading-order-later");
    expect(earlier(first)).toBeDisabled();
    expect(later(third)).toBeDisabled();
    expect(earlier(third)).toBeDisabled();
    expect(later(second)).toBeDisabled();
    fireEvent.click(later(first));
    fireEvent.click(earlier(second));
    expect(control.move).toHaveBeenNthCalledWith(1, 0, 0, 1);
    expect(control.move).toHaveBeenNthCalledWith(2, 0, 1, 0);
  });

  it("names each row's move buttons by its position and the start of its text", () => {
    const long = "A paragraph long enough that its name is cut short";
    renderView({
      pages: [{ ...OPEN_PAGE, rows: [row("1", "First"), row("2", long)] }],
    });
    const names = screen
      .getAllByTestId("pdf-editor-reading-order-earlier")
      .map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual([
      "pdfTextEditor.review.readingOrder.earlier 1 First",
      "pdfTextEditor.review.readingOrder.earlier 2 A paragraph long enough that its name is...",
    ]);
  });

  it("names a form field's row as one", () => {
    renderView({
      pages: [
        {
          ...OPEN_PAGE,
          rows: [
            {
              ...row("1", ""),
              mcids: [],
              widgets: [0],
              target: { kind: "formField", id: "widget-0" },
            },
          ],
        },
      ],
    });
    expect(rows()[0]).toHaveTextContent(
      "pdfTextEditor.review.readingOrder.formField",
    );
  });

  it("selects a unit on the page from its row", () => {
    const { control } = renderView();
    fireEvent.click(within(rows()[1]).getByText("Second"));
    expect(control.select).toHaveBeenCalledWith(0, OPEN_PAGE.rows![1]);
  });

  it("orders an open page by its layout from its header", () => {
    const { control } = renderView();
    fireEvent.click(
      within(pages()[0]).getByTestId("pdf-editor-reading-order-layout"),
    );
    expect(control.orderByLayout).toHaveBeenCalledWith(0);
  });

  it("orders a closed page by its layout, whose order is not known yet", () => {
    const { control } = renderView();
    const layout = within(pages()[1]).getByTestId(
      "pdf-editor-reading-order-layout",
    );
    expect(layout).toBeEnabled();
    fireEvent.click(layout);
    expect(control.orderByLayout).toHaveBeenCalledWith(1);
  });

  it("disables the layout order for a page that already reads that way", () => {
    renderView({ pages: [{ ...OPEN_PAGE, canOrderByLayout: false }] });
    expect(
      screen.getByTestId("pdf-editor-reading-order-layout"),
    ).toBeDisabled();
  });

  it("orders every page by layout from the menu", () => {
    const { control } = renderView();
    fireEvent.click(screen.getByTestId("pdf-editor-reading-order-menu"));
    fireEvent.click(
      screen.getByRole("menuitem", {
        name: "pdfTextEditor.review.readingOrder.allByLayout",
      }),
    );
    expect(control.orderAllByLayout).toHaveBeenCalled();
  });

  it("changes no order while every page is being ordered", () => {
    renderView({ busy: true });
    for (const testId of [
      "pdf-editor-reading-order-earlier",
      "pdf-editor-reading-order-later",
      "pdf-editor-reading-order-layout",
    ]) {
      for (const button of screen.getAllByTestId(testId)) {
        expect(button).toBeDisabled();
      }
    }
    fireEvent.click(screen.getByTestId("pdf-editor-reading-order-menu"));
    expect(
      screen.getByRole("menuitem", {
        name: "pdfTextEditor.review.readingOrder.allByLayout",
      }),
    ).toBeDisabled();
  });

  it("says so when nothing on an open page is tagged", () => {
    renderView({
      pages: [{ ...OPEN_PAGE, rows: [], canOrderByLayout: false }],
    });
    expect(
      screen.getByTestId("pdf-editor-reading-order-none"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("pdf-editor-reading-order-layout"),
    ).toBeDisabled();
  });

  it("goes back to the summary, even while the document is not ready", () => {
    const { onBack } = renderView(null);
    expect(screen.queryAllByTestId("pdf-editor-reading-order-page")).toEqual(
      [],
    );
    fireEvent.click(screen.getByTestId("pdf-editor-reading-order-back"));
    expect(onBack).toHaveBeenCalled();
  });
});
