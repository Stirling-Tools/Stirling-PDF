import { describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import OCRAutomationSettings from "@editor/components/tools/ocr/OCRAutomationSettings";
import { defaultParameters } from "@editor/hooks/tools/ocr/useOCRParameters";

vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { languages: [] } }) },
}));

function renderSettings(onParameterChange = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <OCRAutomationSettings
          parameters={defaultParameters}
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

    fireEvent.click(
      screen.getByLabelText("ocr.settings.advancedOptions.deskew"),
    );
    expect(onParameterChange).toHaveBeenCalledWith("additionalOptions", [
      "deskew",
    ]);

    fireEvent.click(
      screen.getByLabelText("ocr.settings.compatibilityMode.label"),
    );
    expect(onParameterChange).toHaveBeenCalledWith("ocrRenderType", "sandwich");
  });
});
