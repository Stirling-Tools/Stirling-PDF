import { useTranslation } from "react-i18next";
import { SidebarTooltipContent } from "@editor/types/tips";

export const useMergeTips = (): SidebarTooltipContent => {
  const { t } = useTranslation();

  return {
    header: {
      title: t("merge.tooltip.header.title", "Merge Settings Overview"),
    },
    tips: [
      {
        title: t(
          "merge.removeDigitalSignature.tooltip.title",
          "Remove Digital Signature",
        ),
        description: t(
          "merge.removeDigitalSignature.tooltip.description",
          "Digital signatures will be invalidated when merging files. Check this to remove them from the final merged PDF.",
        ),
      },
      {
        title: t("merge.generateBookmarks.tooltip.title", "Bookmarks"),
        description: t(
          "merge.generateBookmarks.tooltip.description",
          "Adds a bookmark for every merged file to the PDF's bookmark panel, so you can jump to the start of each file.",
        ),
      },
      {
        title: t(
          "merge.generateTableOfContentsPage.tooltip.title",
          "Contents Page",
        ),
        description: t(
          "merge.generateTableOfContentsPage.tooltip.description",
          "Inserts a page at the start of the merged PDF that lists every file and the page it starts on.",
        ),
      },
    ],
  };
};
