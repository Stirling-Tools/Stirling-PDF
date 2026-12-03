import { useTranslation } from "react-i18next";
import { SidebarTooltipContent } from "@editor/types/tips";

export const useOCRTips = (): SidebarTooltipContent => {
  const { t } = useTranslation();

  return {
    header: {
      title: t("ocr.tooltip.header.title", "OCR Settings Overview"),
    },
    tips: [
      {
        title: t("ocr.tooltip.mode.title", "OCR Mode"),
        description: t(
          "ocr.tooltip.mode.text",
          "Optical Character Recognition (OCR) helps you turn scanned or screenshotted pages into text you can search, copy, or highlight.",
        ),
        bullets: [
          t(
            "ocr.tooltip.mode.bullet1",
            "Auto skips pages that already contain text layers.",
          ),
          t(
            "ocr.tooltip.mode.bullet2",
            "Force re-OCRs every page and replaces all the text.",
          ),
          t(
            "ocr.tooltip.mode.bullet3",
            "Strict halts if any selectable text is found.",
          ),
        ],
      },
      {
        title: t("ocr.tooltip.languages.title", "Languages"),
        description: t(
          "ocr.tooltip.languages.text",
          "Improve OCR accuracy by specifying the expected languages. Choose one or more languages to guide detection.",
        ),
      },
      {
        title: t("ocr.tooltip.rotatePages.title", "Automatically Rotate Pages"),
        description: t(
          "ocr.tooltip.rotatePages.text",
          "Detects pages that were scanned sideways or upside down and turns them the right way up.",
        ),
      },
      {
        title: t("ocr.tooltip.deskew.title", "Straighten Tilted Pages"),
        description: t(
          "ocr.tooltip.deskew.text",
          "Automatically corrects skewed or tilted pages to improve OCR accuracy. Useful for scanned documents that weren't perfectly aligned.",
        ),
      },
    ],
  };
};
