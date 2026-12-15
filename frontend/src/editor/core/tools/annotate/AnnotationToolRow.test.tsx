import { act, fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnotationToolId } from "@editor/components/viewer/viewerTypes";
import {
  AnnotationToolRow,
  type AnnotationTool,
} from "@editor/tools/annotate/AnnotationToolRow";
import {
  DEFAULT_ANNOTATION_STYLE,
  type AnnotationStyle,
} from "@editor/tools/annotate/rememberedAnnotationStyle";
import { useStyleFlyout } from "@editor/tools/annotate/useStyleFlyout";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string, values?: Record<string, string>) =>
      fallback.replace("{{tool}}", values?.tool ?? ""),
  }),
}));

const DRAWING: AnnotationTool[] = [
  { id: "ink", label: "Pen", icon: "pencil" },
  { id: "textComment", label: "Comment", icon: "message-square" },
];
const SHAPES: AnnotationTool[] = [
  { id: "square", label: "Square", icon: "square" },
  { id: "line", label: "Line", icon: "slash" },
  { id: "text", label: "Text box", icon: "type" },
];

const onActivate = vi.fn();
const onStyleChange = vi.fn();

function Rows({
  activeTool,
  initialStyle,
}: {
  activeTool: AnnotationToolId;
  initialStyle?: Partial<AnnotationStyle>;
}) {
  const flyout = useStyleFlyout();
  const [style, setStyle] = useState<AnnotationStyle>({
    ...DEFAULT_ANNOTATION_STYLE,
    ...initialStyle,
  });
  return (
    <MantineProvider env="test">
      {[DRAWING, SHAPES].map((tools) => (
        <AnnotationToolRow
          key={tools[0].id}
          tools={tools}
          activeTool={activeTool}
          disabled={false}
          flyout={flyout}
          style={style}
          onActivate={onActivate}
          onStyleChange={(tool, patch) => {
            onStyleChange(tool, patch);
            setStyle((current) => ({ ...current, ...patch }));
          }}
        />
      ))}
    </MantineProvider>
  );
}

const renderRows = (
  activeTool: AnnotationToolId = "select",
  initialStyle?: Partial<AnnotationStyle>,
) => render(<Rows activeTool={activeTool} initialStyle={initialStyle} />);

const button = (name: string) => screen.getByRole("button", { name });
const flyoutOf = (name: string) =>
  screen.queryByRole("dialog", { name: `${name} style` });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const mouse = { pointerType: "mouse", buttons: 0 };
const hover = (name: string) => {
  fireEvent.pointerEnter(button(name), mouse);
  wait(250);
};

describe("AnnotationToolRow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it("opens a tool's style on hover and closes it once the mouse leaves", () => {
    renderRows();
    fireEvent.pointerEnter(button("Pen"), mouse);
    wait(100);
    expect(flyoutOf("Pen")).toBeNull();
    wait(150);
    expect(flyoutOf("Pen")).toBeInTheDocument();
    expect(button("Pen")).toHaveAttribute("aria-expanded", "true");

    fireEvent.pointerLeave(button("Pen"), mouse);
    wait(300);
    expect(flyoutOf("Pen")).toBeNull();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("stays open while the mouse moves from the button into the flyout", () => {
    renderRows();
    hover("Pen");
    fireEvent.pointerLeave(button("Pen"), mouse);
    wait(100);
    fireEvent.pointerEnter(flyoutOf("Pen")!, mouse);
    wait(1000);
    expect(flyoutOf("Pen")).toBeInTheDocument();
  });

  it("stays open during a drag that runs outside it", () => {
    renderRows();
    hover("Square");
    fireEvent.pointerLeave(flyoutOf("Square")!, { ...mouse, buttons: 1 });
    wait(1000);
    expect(flyoutOf("Square")).toBeInTheDocument();
    fireEvent.pointerUp(window);
    wait(300);
    expect(flyoutOf("Square")).toBeNull();
  });

  it("shows one flyout at a time across rows", () => {
    renderRows();
    hover("Pen");
    fireEvent.pointerLeave(button("Pen"), mouse);
    hover("Square");
    expect(flyoutOf("Pen")).toBeNull();
    expect(flyoutOf("Square")).toBeInTheDocument();
  });

  it("keeps a flyout open when it is clicked, though other rows see that as outside", () => {
    renderRows();
    hover("Pen");
    const red = button("Red");
    fireEvent.mouseDown(red);
    fireEvent.click(red);
    expect(flyoutOf("Pen")).toBeInTheDocument();
    expect(onStyleChange).toHaveBeenCalledExactlyOnceWith("ink", {
      inkColor: "#cc0000",
    });
    expect(red).toHaveAttribute("aria-pressed", "true");
  });

  it("opens on a tap of the tool already in use, not on the first tap", () => {
    const { rerender } = renderRows();
    const tap = () => {
      fireEvent.pointerEnter(button("Pen"), { pointerType: "touch" });
      fireEvent.click(button("Pen"));
      wait(1000);
    };
    tap();
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("ink");
    expect(flyoutOf("Pen")).toBeNull();

    rerender(<Rows activeTool="ink" />);
    tap();
    expect(flyoutOf("Pen")).toBeInTheDocument();
  });

  it("opens with ArrowDown, takes focus, and gives it back on Escape", () => {
    renderRows();
    button("Pen").focus();
    fireEvent.keyDown(button("Pen"), { key: "ArrowDown" });
    wait(50);
    expect(flyoutOf("Pen")).toContainElement(
      document.activeElement as HTMLElement,
    );

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(flyoutOf("Pen")).toBeNull();
    expect(button("Pen")).toHaveFocus();
  });

  it("offers no flyout for a tool without a style", () => {
    renderRows("textComment");
    hover("Comment");
    fireEvent.click(button("Comment"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button("Comment")).not.toHaveAttribute("aria-haspopup");
  });

  it("sets a shape's fill on its own tab, and every opacity together", () => {
    renderRows();
    hover("Square");
    fireEvent.click(button("Fill"));
    expect(button("None")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button("Yellow"));
    expect(onStyleChange).toHaveBeenLastCalledWith("square", {
      shapeFillColor: "#ffd54f",
    });

    fireEvent.keyDown(screen.getByRole("slider", { name: "Opacity" }), {
      key: "ArrowLeft",
    });
    expect(onStyleChange).toHaveBeenLastCalledWith("square", {
      shapeOpacity: 99,
      shapeStrokeOpacity: 99,
      shapeFillOpacity: 99,
    });
  });

  it("shows a width copied from an annotation among the choices", () => {
    renderRows("select", { shapeThickness: 5 });
    hover("Line");
    expect(screen.getByRole("radio", { name: "5" })).toBeChecked();
  });

  it("shows a line at its thinnest when the shared shape border is off", () => {
    renderRows("select", { shapeThickness: 0 });
    hover("Line");
    expect(screen.getByRole("radio", { name: "1" })).toBeChecked();
  });

  it("marks a colour outside the palette as custom", () => {
    renderRows("select", { textColor: "#123456" });
    hover("Text box");
    expect(button("Custom color")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button("Custom color"));
    expect(screen.getByRole("slider", { name: "Hue" })).toBeInTheDocument();
  });
});
