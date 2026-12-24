// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Field } from "@editor/tools/pdfTextEditor/components/inspector/InspectorPrimitives";
import { SidebarProvider } from "@editor/contexts/SidebarContext";

// The card stays invisible until it has measured the tool panel, which jsdom
// cannot lay out; the browser specs cover where it lands.
const HIDDEN_UNTIL_PLACED = { hidden: true };
const HINT = "Screen readers switch voice to this language.";
// The i18n mock returns keys, so the trigger's derived name is the key itself.
const INFO_BUTTON_NAME = "common.moreInformationAbout";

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
  return screen.getByRole("button", { name: INFO_BUTTON_NAME });
}

describe("Field hint", () => {
  it("shows the hint when the pointer rests on its icon", async () => {
    fireEvent.pointerEnter(renderField());
    expect(
      await screen.findByRole("dialog", HIDDEN_UNTIL_PLACED),
    ).toHaveTextContent(HINT);
  });

  it("shows the hint when its icon takes keyboard focus", async () => {
    const icon = renderField();
    fireEvent.focus(icon);
    expect(
      await screen.findByRole("dialog", HIDDEN_UNTIL_PLACED),
    ).toHaveTextContent(HINT);
  });
});
