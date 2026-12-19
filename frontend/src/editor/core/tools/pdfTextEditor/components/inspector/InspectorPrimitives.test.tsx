// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  Field,
  PointsInput,
  lengthUnitFor,
} from "@editor/tools/pdfTextEditor/components/inspector/InspectorPrimitives";
import { SidebarProvider } from "@editor/contexts/SidebarContext";

// The card stays invisible until it has measured the tool panel, which jsdom
// cannot lay out; the browser specs cover where it lands.
const HIDDEN_UNTIL_PLACED = { hidden: true };
const HINT = "Screen readers switch voice to this language.";

function renderField() {
  render(
    <MantineProvider env="test">
      {/* The hint opens beside the tool panel, as the panel's other (i)s do. */}
      <SidebarProvider>
        <Field label="Language" hint={HINT}>
          <input />
        </Field>
      </SidebarProvider>
    </MantineProvider>,
  );
  return screen.getByRole("button", { name: HINT });
}

describe("Field hint", () => {
  it("shows the hint when the pointer rests on its icon", async () => {
    fireEvent.pointerEnter(renderField());
    expect(
      await screen.findByRole("tooltip", HIDDEN_UNTIL_PLACED),
    ).toHaveTextContent(HINT);
  });

  it("shows the hint when its icon takes keyboard focus", async () => {
    const icon = renderField();
    fireEvent.focus(icon);
    expect(
      await screen.findByRole("tooltip", HIDDEN_UNTIL_PLACED),
    ).toHaveTextContent(HINT);
  });
});

describe("lengths", () => {
  it("uses inches where letter paper is the norm and mm elsewhere", () => {
    expect(lengthUnitFor(["en-US"])).toBe("in");
    expect(lengthUnitFor(["en-CA"])).toBe("in");
    expect(lengthUnitFor(["en-GB"])).toBe("mm");
    expect(lengthUnitFor(["de"])).toBe("mm");
    expect(lengthUnitFor(["en-Latn-US"])).toBe("in");
    expect(lengthUnitFor(["zh-Hant"])).toBe("mm");
  });

  it("shows points as mm and commits a typed mm value as points", () => {
    const onCommit = vi.fn();
    render(
      <MantineProvider env="test">
        <PointsInput
          value={72}
          unit="mm"
          label="X"
          prefix="X"
          onCommit={onCommit}
        />
      </MantineProvider>,
    );
    const input = screen.getByLabelText("X") as HTMLInputElement;
    expect(input.value).toBe("25.4");
    expect(screen.getByText("mm")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "50.8" } });
    expect(onCommit).toHaveBeenCalledWith(expect.closeTo(144, 3));
  });
});
