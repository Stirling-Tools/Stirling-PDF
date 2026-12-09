import { useState } from "react";
import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AddPageNumbersSettings from "@editor/components/tools/addPageNumbers/AddPageNumbersSettings";
import {
  defaultParameters,
  type AddPageNumbersParameters,
} from "@editor/components/tools/addPageNumbers/useAddPageNumbersParameters";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback }),
  Trans: ({ defaults }: { defaults: string }) => defaults,
}));
// Stands in for the preview's position grid.
vi.mock("@editor/components/tools/addPageNumbers/PageNumberPreview", () => ({
  default: ({
    onParameterChange,
  }: {
    onParameterChange: (key: "position", value: number) => void;
  }) =>
    [3, 9].map((position) => (
      <button
        key={position}
        onClick={() => onParameterChange("position", position)}
      >
        {`Position ${position}`}
      </button>
    )),
}));

const renderSettings = (
  parameters: AddPageNumbersParameters,
  automation = false,
) => {
  const onParameterChange = vi.fn();
  render(
    <MantineProvider env="test">
      <AddPageNumbersSettings
        parameters={parameters}
        onParameterChange={onParameterChange}
        automation={automation}
      />
    </MantineProvider>,
  );
  return onParameterChange;
};

// Holds the parameters like the tool does, so a switch back sees the switch before it.
const renderStateful = (initial: AddPageNumbersParameters) => {
  const onParameterChange = vi.fn();
  const Harness = () => {
    const [parameters, setParameters] = useState(initial);
    return (
      <AddPageNumbersSettings
        parameters={parameters}
        onParameterChange={(key, value) => {
          onParameterChange(key, value);
          setParameters((current) => ({ ...current, [key]: value }));
        }}
      />
    );
  };
  render(
    <MantineProvider env="test">
      <Harness />
    </MantineProvider>,
  );
  return onParameterChange;
};

describe("Bates style", () => {
  it("switches to bottom-right and leaves zero-pad alone", async () => {
    const onParameterChange = renderSettings(defaultParameters);

    await userEvent.click(screen.getByText("Bates"));

    expect(onParameterChange).toHaveBeenCalledWith("numberingStyle", "bates");
    expect(onParameterChange).toHaveBeenCalledWith("position", 9);
    expect(onParameterChange).not.toHaveBeenCalledWith(
      "zeroPad",
      expect.anything(),
    );
  });

  it("puts the number back where it was on switching back", async () => {
    const onParameterChange = renderStateful(defaultParameters);

    await userEvent.click(screen.getByText("Bates"));
    await userEvent.click(screen.getByText("Page numbers"));

    expect(onParameterChange).toHaveBeenLastCalledWith(
      "position",
      defaultParameters.position,
    );
  });

  it("keeps a position chosen while on Bates", async () => {
    const onParameterChange = renderStateful({
      ...defaultParameters,
      numberingStyle: "bates",
      position: 3,
    });

    await userEvent.click(screen.getByText("Page numbers"));

    expect(onParameterChange).not.toHaveBeenCalledWith(
      "position",
      expect.anything(),
    );
  });

  it("keeps bottom-right when it was picked on Bates", async () => {
    const onParameterChange = renderStateful(defaultParameters);

    await userEvent.click(screen.getByText("Bates"));
    await userEvent.click(screen.getByText("Position 3"));
    await userEvent.click(screen.getByText("Position 9"));
    await userEvent.click(screen.getByText("Page numbers"));

    expect(onParameterChange).not.toHaveBeenCalledWith(
      "position",
      defaultParameters.position,
    );
  });

  it("edits Bates digits, not zero-pad", async () => {
    const onParameterChange = renderSettings({
      ...defaultParameters,
      numberingStyle: "bates",
    });

    const digits = screen.getByRole("textbox", { name: "Digits" });
    expect((digits as HTMLInputElement).value).toBe("6");
    await userEvent.clear(digits);
    await userEvent.type(digits, "8");

    expect(onParameterChange).toHaveBeenLastCalledWith("batesDigits", 8);
  });

  it("asks for prefix, suffix and digits instead of custom text and pages", () => {
    renderSettings({ ...defaultParameters, numberingStyle: "bates" });

    expect(screen.getByRole("textbox", { name: "Prefix" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Suffix" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Digits" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Pages to Number" })).toBe(
      null,
    );
    expect(screen.queryByRole("textbox", { name: "Custom Text Format" })).toBe(
      null,
    );
  });

  it("says numbering restarts per file in an automation", () => {
    renderSettings(defaultParameters, true);

    expect(
      screen.getByText(/In an automation each file is numbered/),
    ).toBeTruthy();
    expect(screen.queryByText(/across all the selected files/)).toBe(null);
  });
});
