import type { Meta, StoryObj } from "@storybook/react-vite";
import { http, HttpResponse } from "msw";
import OCRAutomationSettings from "@editor/components/tools/ocr/OCRAutomationSettings";
import {
  defaultParameters,
  OCRParameters,
} from "@editor/hooks/tools/ocr/useOCRParameters";

const meta = {
  title: "Tools/OCR & Cleanup scans/Parts/OCRAutomationSettings",
  component: OCRAutomationSettings,
  parameters: {
    msw: {
      handlers: [
        http.get("*/api/v1/ui-data/ocr-pdf", () =>
          HttpResponse.json({ languages: ["eng", "fra", "deu"] }),
        ),
      ],
    },
  },
} satisfies Meta<typeof OCRAutomationSettings>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    parameters: defaultParameters,
    onParameterChange: () => {},
  },
};

export const WithAdvancedOptions: Story = {
  args: {
    parameters: {
      ...defaultParameters,
      languages: ["eng"],
      ocrType: "force-ocr",
      ocrRenderType: "sandwich",
      additionalOptions: ["deskew", "clean"],
    } satisfies OCRParameters,
    onParameterChange: () => {},
  },
};

export const Disabled: Story = {
  args: {
    parameters: { ...defaultParameters, languages: ["eng"] },
    onParameterChange: () => {},
    disabled: true,
  },
};
