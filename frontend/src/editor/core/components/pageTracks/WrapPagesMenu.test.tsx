// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { WrapPagesMenu } from "@editor/components/pageTracks/WrapPagesMenu";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));

async function openMenu(wrap: boolean) {
  const onChange = vi.fn();
  const onToggleWrap = vi.fn();
  render(
    <MantineProvider env="test">
      <WrapPagesMenu
        wrap={wrap}
        onToggleWrap={onToggleWrap}
        disabled={false}
        columns={{ current: 5, natural: 7, max: 14, onChange }}
      />
    </MantineProvider>,
  );
  const user = userEvent.setup();
  await user.hover(screen.getByRole("button", { name: "Wrap pages" }));
  const input = await screen.findByRole("textbox", { name: "Columns" });
  return { user, input, onChange, onToggleWrap };
}

describe("WrapPagesMenu", () => {
  it("shows the current column count on hover", async () => {
    const { input } = await openMenu(true);
    expect(input).toHaveValue("5");
  });

  it("is empty while pages are not wrapped, with the natural count as the placeholder", async () => {
    const { input } = await openMenu(false);
    expect(input).toHaveValue("");
    expect(input).toHaveAttribute("placeholder", "7");
  });

  it("applies a typed number, replacing the count", async () => {
    const { user, input, onChange } = await openMenu(true);
    await user.click(input);
    await user.keyboard("3");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(3);
  });

  it("waits for the second digit of a longer number", async () => {
    const { user, input, onChange } = await openMenu(true);
    await user.click(input);
    await user.keyboard("12");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(12);
  });

  it("applies a digit that could go on once typing stops, or on Enter", async () => {
    const { user, input, onChange } = await openMenu(true);
    await user.click(input);
    await user.keyboard("1");
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(onChange).toHaveBeenCalledExactlyOnceWith(1));
    await user.clear(input);
    await user.keyboard("1{Enter}");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("goes back to the current count when left empty", async () => {
    const { user, input, onChange } = await openMenu(true);
    await user.clear(input);
    expect(input).toHaveValue("");
    await user.tab();
    expect(input).toHaveValue("5");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("steps from the natural count while pages are not wrapped", async () => {
    const { user, input, onChange } = await openMenu(false);
    await user.click(input);
    await user.keyboard("{ArrowUp}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(7);
  });

  it("still toggles wrapping on click", async () => {
    const { user, onToggleWrap } = await openMenu(true);
    await user.click(screen.getByRole("button", { name: "Wrap pages" }));
    expect(onToggleWrap).toHaveBeenCalledOnce();
  });
});
