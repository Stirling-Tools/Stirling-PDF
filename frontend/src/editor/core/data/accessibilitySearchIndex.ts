import type { IconName } from "@editor/ui/Icon";
import type { ReviewStartTarget } from "@editor/tools/pdfTextEditor/store/reviewMode";

/** An action in the accessibility review that the super search can open. */
export interface AccessibilitySearchEntry {
  id: string;
  labelKey: string;
  labelFallback: string;
  /** Extra English terms to match against. */
  keywords: string[];
  iconName: IconName;
  /** Where the review opens; null opens it where the editor is. */
  start: ReviewStartTarget | null;
  /** Tags every page automatically before going to `start`. */
  autoTag?: boolean;
}

/**
 * The review's actions, in the order the review offers them. Each label is the
 * report's own button label, so a result reads as the button it stands for.
 */
export const ACCESSIBILITY_SEARCH_INDEX: AccessibilitySearchEntry[] = [
  {
    id: "review",
    labelKey: "checkAccessibility.fix.show",
    labelFallback: "Show tagging tool",
    keywords: [
      "accessibility",
      "a11y",
      "review",
      "pdf/ua",
      "screen reader",
      "tags",
    ],
    iconName: "universal-access",
    start: null,
  },
  {
    id: "autoTag",
    labelKey: "checkAccessibility.fix.tagEverything",
    labelFallback: "Auto-tag",
    keywords: ["tag everything", "tag all pages", "automatic tagging"],
    iconName: "sparkles",
    start: "untagged",
    autoTag: true,
  },
  {
    id: "untagged",
    labelKey: "checkAccessibility.fix.untagged",
    labelFallback: "Tag the content",
    keywords: ["untagged", "next untagged", "decorative", "artifact"],
    iconName: "tags",
    start: "untagged",
  },
  {
    id: "image",
    labelKey: "checkAccessibility.fix.image",
    labelFallback: "Describe the images",
    keywords: ["alt text", "alternative text", "figure", "image description"],
    iconName: "image",
    start: "image",
  },
  {
    id: "heading",
    labelKey: "checkAccessibility.fix.heading",
    labelFallback: "Fix the headings",
    keywords: ["heading level", "skipped heading", "outline"],
    iconName: "table-of-contents",
    start: "heading",
  },
  {
    id: "link",
    labelKey: "checkAccessibility.fix.link",
    labelFallback: "Tag the links",
    keywords: ["link description", "hyperlink", "url"],
    iconName: "link",
    start: "link",
  },
  {
    id: "formField",
    labelKey: "checkAccessibility.fix.formField",
    labelFallback: "Tag the form fields",
    keywords: ["form", "field name", "tooltip", "input"],
    iconName: "form-input",
    start: "formField",
  },
  {
    id: "annotation",
    labelKey: "checkAccessibility.fix.annotation",
    labelFallback: "Describe the annotations",
    keywords: ["comment", "annotation description", "drawing"],
    iconName: "message-square",
    start: "annotation",
  },
  {
    id: "readingOrder",
    labelKey: "pdfTextEditor.review.readingOrder.title",
    labelFallback: "Reading order",
    keywords: ["order", "reorder", "sequence", "read aloud"],
    iconName: "list-sort-descending",
    start: "readingOrder",
  },
];
