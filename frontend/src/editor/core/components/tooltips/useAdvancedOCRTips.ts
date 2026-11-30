import { useTranslation } from "react-i18next";
import { SidebarTooltipContent } from "@editor/types/tips";

export const useAdvancedOCRTips = (): SidebarTooltipContent => {
  const { t } = useTranslation();

  return {
    header: {
      title: t("ocr.tooltip.advanced.header.title", "Advanced OCR Processing"),
    },
    tips: [
      {
        title: t(
          "ocr.tooltip.advanced.sidecar.title",
          "Save as a Plain Text File",
        ),
        description: t(
          "ocr.tooltip.advanced.sidecar.text",
          "Generates a separate .txt file alongside the PDF containing all extracted text content for easy access and processing.",
        ),
      },
      {
        title: t(
          "ocr.tooltip.advanced.clean.title",
          "Remove Scan Noise Before OCR",
        ),
        description: t(
          "ocr.tooltip.advanced.clean.text",
          "Removes specks, dark borders and other scanning artifacts from a copy of each page before recognizing text. The pages in the output are unchanged.",
        ),
      },
      {
        title: t(
          "ocr.tooltip.advanced.cleanFinal.title",
          "Remove Scan Noise From Output Pages",
        ),
        description: t(
          "ocr.tooltip.advanced.cleanFinal.text",
          "Applies the same cleanup and keeps the cleaned pages in the output. Can occasionally remove faint marks you wanted to keep.",
        ),
      },
      {
        title: t(
          "ocr.tooltip.advanced.compatibility.title",
          "Compatibility With Older PDF Readers",
        ),
        description: t(
          "ocr.tooltip.advanced.compatibility.text",
          "Uses OCR 'sandwich PDF' mode: results in larger files, but more reliable with certain languages and older PDF software. By default we use hOCR for smaller, modern PDFs.",
        ),
      },
    ],
  };
};
