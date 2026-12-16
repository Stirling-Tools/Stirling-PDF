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
        title: t("ocr.tooltip.advanced.scanNoise.title", "Remove Scan Noise"),
        description: t(
          "ocr.tooltip.advanced.scanNoise.text",
          "Removes specks, dark borders and other scanning artifacts so text is recognized more accurately.",
        ),
        bullets: [
          t(
            "ocr.tooltip.advanced.scanNoise.bullet1",
            "Before OCR only cleans the copy used to read the text. The pages in the output are unchanged.",
          ),
          t(
            "ocr.tooltip.advanced.scanNoise.bullet2",
            "Before OCR and in output also puts the cleaned pages in the output. This can occasionally remove faint marks you wanted to keep.",
          ),
        ],
      },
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
          "ocr.tooltip.advanced.compatibility.title",
          "Compatibility With Older PDF Readers",
        ),
        description: t(
          "ocr.tooltip.advanced.compatibility.text",
          "Works more reliably with older PDF software and some languages, but produces larger files.",
        ),
      },
    ],
  };
};
