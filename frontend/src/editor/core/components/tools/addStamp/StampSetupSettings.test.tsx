// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StampSetupSettings from "@editor/components/tools/addStamp/StampSetupSettings";
import { defaultParameters } from "@editor/components/tools/addStamp/useAddStampParameters";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string) => defaultValue ?? key,
  }),
  Trans: ({ defaults, i18nKey }: { defaults?: string; i18nKey: string }) =>
    defaults ?? i18nKey,
}));

describe("StampSetupSettings image preview", () => {
  const onParameterChange = vi.fn();
  const stampImage = new File(["image"], "stamp.png", {
    type: "image/png",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderImageStamp = () =>
    render(
      <MantineProvider>
        <StampSetupSettings
          parameters={{
            ...defaultParameters,
            stampType: "image",
            stampImage,
          }}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>,
    );

  it("creates one preview URL per selected image, not per render", () => {
    const createObjectURL = vi.mocked(URL.createObjectURL);
    const { rerender } = renderImageStamp();

    expect(createObjectURL).toHaveBeenCalledTimes(1);

    rerender(
      <MantineProvider>
        <StampSetupSettings
          parameters={{
            ...defaultParameters,
            stampType: "image",
            stampImage,
            pageNumbers: "2",
          }}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>,
    );

    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("revokes the preview URL when the component unmounts", () => {
    const revokeObjectURL = vi.mocked(URL.revokeObjectURL);
    const { unmount } = renderImageStamp();

    unmount();

    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});

describe("StampSetupSettings custom font", () => {
  const onParameterChange = vi.fn();
  const customFont = new File(["font-bytes"], "MyBrandFont.ttf", {
    type: "font/ttf",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls onParameterChange when a custom font file is selected", () => {
    const { container, getByRole } = render(
      <MantineProvider>
        <StampSetupSettings
          parameters={{
            ...defaultParameters,
            stampType: "text",
          }}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>,
    );

    const input = container.querySelector(
      "#stamp-custom-font-input",
    ) as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.accept).toBe(".ttf");

    const clickSpy = vi.spyOn(input, "click");
    fireEvent.click(getByRole("button", { name: "Choose Font File" }));
    expect(clickSpy).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { files: [customFont] } });
    expect(onParameterChange).toHaveBeenCalledWith("customFont", customFont);
  });

  it("rejects empty (0-byte) font files and preserves existing selection", () => {
    const emptyFont = new File([], "empty.ttf", { type: "font/ttf" });
    const { container, getByRole, getByText } = render(
      <MantineProvider>
        <StampSetupSettings
          parameters={{
            ...defaultParameters,
            stampType: "text",
            customFont,
          }}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>,
    );

    const input = container.querySelector(
      "#stamp-custom-font-input",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [emptyFont] } });

    expect(onParameterChange).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toContain("empty");
    expect(getByText("MyBrandFont.ttf")).toBeTruthy();
  });

  it("disables Alphabet selector and allows clearing when customFont is set", () => {
    const { getByLabelText, getByText, getByRole } = render(
      <MantineProvider>
        <StampSetupSettings
          parameters={{
            ...defaultParameters,
            stampType: "text",
            customFont,
          }}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>,
    );

    const alphabetInput = getByLabelText("Alphabet", {
      selector: "input",
    }) as HTMLInputElement;
    expect(alphabetInput.disabled).toBe(true);
    expect(getByText("MyBrandFont.ttf")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Clear" }));
    expect(onParameterChange).toHaveBeenCalledWith("customFont", undefined);
  });
});
