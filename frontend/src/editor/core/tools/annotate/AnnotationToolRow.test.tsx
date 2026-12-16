// @vitest-environment jsdom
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
  { id: "inkHighlighter", label: "Freehand Highlighter", icon: "brush" },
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
  initialTool,
  initialStyle,
}: {
  initialTool: AnnotationToolId;
  initialStyle?: Partial<AnnotationStyle>;
}) {
  const [activeTool, setActiveTool] = useState(initialTool);
  const flyout = useStyleFlyout(activeTool);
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
          onActivate={(tool) => {
            onActivate(tool);
            setActiveTool(tool);
          }}
          onStyleChange={(patch) => {
            onStyleChange(patch);
            setStyle((current) => ({ ...current, ...patch }));
          }}
        />
      ))}
    </MantineProvider>
  );
}

const renderRows = (
  initialTool: AnnotationToolId,
  initialStyle?: Partial<AnnotationStyle>,
) => render(<Rows initialTool={initialTool} initialStyle={initialStyle} />);

const button = (name: string) => screen.getByRole("button", { name });
const flyoutOf = (name: string) =>
  screen.queryByRole("dialog", { name: `${name} style` });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const mouse = { pointerType: "mouse", buttons: 0 };
const hover = (name: string) => {
  fireEvent.pointerEnter(button(name), mouse);
  wait(250);
};
const leave = (name: string) => fireEvent.pointerLeave(button(name), mouse);

describe("AnnotationToolRow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it("opens the tool in use on hover and closes once the mouse leaves", () => {
    renderRows("ink");
    fireEvent.pointerEnter(button("Pen"), mouse);
    wait(100);
    expect(flyoutOf("Pen")).toBeNull();
    wait(150);
    expect(flyoutOf("Pen")).toBeInTheDocument();
    expect(button("Pen")).toHaveAttribute("aria-expanded", "true");

    leave("Pen");
    wait(300);
    expect(flyoutOf("Pen")).toBeNull();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("stays closed when the mouse rests on a tool that is not in use", () => {
    renderRows("ink");
    hover("Square");
    wait(1000);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens at once when a mouse click picks a tool, and again on later hovers", () => {
    renderRows("select");
    hover("Square");
    fireEvent.click(button("Square"));
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("square");
    expect(flyoutOf("Square")).toBeInTheDocument();

    leave("Square");
    wait(300);
    expect(flyoutOf("Square")).toBeNull();
    hover("Square");
    expect(flyoutOf("Square")).toBeInTheDocument();
  });

  it("picks a tool from the keyboard without opening its style", () => {
    renderRows("select");
    fireEvent.click(button("Square"));
    wait(1000);
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("square");
    expect(flyoutOf("Square")).toBeNull();
  });

  it("stays open while the mouse moves from the button into the flyout", () => {
    renderRows("ink");
    hover("Pen");
    leave("Pen");
    wait(100);
    fireEvent.pointerEnter(flyoutOf("Pen")!, mouse);
    wait(1000);
    expect(flyoutOf("Pen")).toBeInTheDocument();
  });

  it("stays open during a drag that runs outside it", () => {
    renderRows("square");
    hover("Square");
    fireEvent.pointerLeave(flyoutOf("Square")!, { ...mouse, buttons: 1 });
    wait(1000);
    expect(flyoutOf("Square")).toBeInTheDocument();
    fireEvent.pointerUp(window);
    wait(300);
    expect(flyoutOf("Square")).toBeNull();
  });

  it("closes on the way across other tools, and moves to the next one picked", () => {
    renderRows("ink");
    hover("Pen");
    leave("Pen");
    hover("Square");
    wait(50);
    expect(flyoutOf("Pen")).toBeNull();

    hover("Pen");
    leave("Pen");
    fireEvent.pointerEnter(button("Square"), mouse);
    fireEvent.click(button("Square"));
    expect(flyoutOf("Pen")).toBeNull();
    expect(flyoutOf("Square")).toBeInTheDocument();
  });

  it("keeps a flyout open when it is clicked, though other rows see that as outside", () => {
    renderRows("ink");
    hover("Pen");
    const red = button("Red");
    fireEvent.mouseDown(red);
    fireEvent.click(red);
    expect(flyoutOf("Pen")).toBeInTheDocument();
    expect(onStyleChange).toHaveBeenCalledExactlyOnceWith({
      inkColor: "#cc0000",
    });
    expect(red).toHaveAttribute("aria-pressed", "true");
  });

  it("opens on a tap of the tool already in use, not on the first tap", () => {
    renderRows("select");
    const tap = () => {
      fireEvent.pointerEnter(button("Pen"), { pointerType: "touch" });
      fireEvent.click(button("Pen"));
      wait(1000);
    };
    tap();
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("ink");
    expect(flyoutOf("Pen")).toBeNull();

    tap();
    expect(flyoutOf("Pen")).toBeInTheDocument();
  });

  it("picks and opens a tool with ArrowDown, and gives focus back on Escape", () => {
    renderRows("select");
    button("Pen").focus();
    fireEvent.keyDown(button("Pen"), { key: "ArrowDown" });
    wait(50);
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("ink");
    expect(flyoutOf("Pen")).toContainElement(
      document.activeElement as HTMLElement,
    );

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(flyoutOf("Pen")).toBeNull();
    expect(button("Pen")).toHaveFocus();
  });

  it("leaves Escape to another dialog that has focus", () => {
    renderRows("ink");
    hover("Pen");
    render(
      <div role="dialog" aria-label="Clear all annotations?">
        <button type="button">Cancel</button>
      </div>,
    );
    const cancel = button("Cancel");
    cancel.focus();
    const onEscape = vi.fn();
    cancel.addEventListener("keydown", onEscape);

    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledOnce();
    expect(cancel).toHaveFocus();
  });

  it("gives focus back to the tool when leaving closes the control in use", () => {
    renderRows("ink");
    hover("Pen");
    screen.getByRole("radio", { name: "4" }).focus();
    fireEvent.pointerLeave(flyoutOf("Pen")!, mouse);
    wait(300);
    expect(flyoutOf("Pen")).toBeNull();
    expect(button("Pen")).toHaveFocus();
  });

  it("leaves focus alone when leaving closes it and focus is elsewhere", () => {
    renderRows("ink");
    hover("Pen");
    button("Line").focus();
    fireEvent.pointerLeave(flyoutOf("Pen")!, mouse);
    wait(300);
    expect(flyoutOf("Pen")).toBeNull();
    expect(button("Line")).toHaveFocus();
  });

  it("offers no flyout for a tool without a style", () => {
    renderRows("textComment");
    hover("Comment");
    fireEvent.click(button("Comment"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button("Comment")).not.toHaveAttribute("aria-haspopup");
  });

  it("sets a shape's fill on its own tab, and every opacity together", () => {
    renderRows("square");
    hover("Square");
    fireEvent.click(button("Fill"));
    expect(button("None")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button("Yellow"));
    expect(onStyleChange).toHaveBeenLastCalledWith({
      shapeFillColor: "#ffd54f",
    });

    fireEvent.keyDown(screen.getByRole("slider", { name: "Opacity" }), {
      key: "ArrowLeft",
    });
    expect(onStyleChange).toHaveBeenLastCalledWith({
      shapeOpacity: 99,
      shapeStrokeOpacity: 99,
      shapeFillOpacity: 99,
    });
  });

  it("shows a width copied from an annotation among the choices", () => {
    renderRows("line", { shapeThickness: 5 });
    hover("Line");
    expect(screen.getByRole("radio", { name: "5" })).toBeChecked();
  });

  it("shows the width a pen or highlighter draws with, even below its presets", () => {
    const { unmount } = renderRows("ink", { inkWidth: 0.5 });
    hover("Pen");
    expect(screen.getByRole("radio", { name: "0.5" })).toBeChecked();
    unmount();

    renderRows("inkHighlighter", { freehandHighlighterWidth: 2 });
    hover("Freehand Highlighter");
    expect(screen.getByRole("radio", { name: "2" })).toBeChecked();
  });

  it("shows a line at its thinnest when the shared shape border is off", () => {
    renderRows("line", { shapeThickness: 0 });
    hover("Line");
    expect(screen.getByRole("radio", { name: "1" })).toBeChecked();
  });

  it("marks a colour outside the palette as custom", () => {
    renderRows("text", { textColor: "#123456" });
    hover("Text box");
    expect(button("Custom color")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button("Custom color"));
    expect(screen.getByRole("slider", { name: "Hue" })).toBeInTheDocument();
  });
});
