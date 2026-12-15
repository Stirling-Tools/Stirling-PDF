// @vitest-environment jsdom
import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OCRAutomationSettings from "@editor/components/tools/ocr/OCRAutomationSettings";
import {
  defaultParameters,
  type OCRParameters,
} from "@editor/hooks/tools/ocr/useOCRParameters";

vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { languages: [] } }) },
}));

function renderSettings(
  onParameterChange = vi.fn(),
  parameters: OCRParameters = defaultParameters,
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <OCRAutomationSettings
          parameters={parameters}
          onParameterChange={onParameterChange}
        />
      </MantineProvider>
    </QueryClientProvider>,
  );
  return onParameterChange;
}

describe("OCRAutomationSettings", () => {
  test("offers the OCR tool's processing options", () => {
    const onParameterChange = renderSettings();

    fireEvent.click(screen.getByLabelText("ocr.settings.deskew"));
    expect(onParameterChange).toHaveBeenCalledWith("additionalOptions", [
      "deskew",
    ]);

    fireEvent.click(
      screen.getByLabelText("ocr.settings.compatibilityMode.label"),
    );
    expect(onParameterChange).toHaveBeenCalledWith("ocrRenderType", "sandwich");
  });

  test.each([
    [["cleanFinal", "sidecar"], "off", ["sidecar"]],
    [["cleanFinal", "sidecar"], "ocr", ["sidecar", "clean"]],
    [["sidecar"], "ocrAndOutput", ["sidecar", "clean", "cleanFinal"]],
  ])("scan noise %j -> %s sends %j", (initial, option, expected) => {
    const onParameterChange = renderSettings(vi.fn(), {
      ...defaultParameters,
      additionalOptions: initial,
    });

    fireEvent.click(
      screen.getByRole("textbox", { name: "ocr.settings.scanNoise.label" }),
    );
    fireEvent.click(
      screen.getByRole("option", { name: `ocr.settings.scanNoise.${option}` }),
    );
    expect(onParameterChange).toHaveBeenCalledWith(
      "additionalOptions",
      expected,
    );
  });
});
