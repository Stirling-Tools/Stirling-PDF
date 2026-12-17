import type { IconName } from "@editor/ui/Icon";
import type { ReviewStartTarget } from "@editor/tools/pdfTextEditor/store/reviewMode";
import type { ReportControl } from "@editor/hooks/tools/checkAccessibility/reportFocus";

/** Where an accessibility search result takes the user. */
export type AccessibilitySearchAction =
  | {
      kind: "review";
      /** Null opens the file at the review's start. */
      start: ReviewStartTarget | null;
      /** Tags every page automatically before going to `start`. */
      autoTag?: boolean;
    }
  | { kind: "report"; control: ReportControl };

/** An accessibility action that the super search can open. */
export interface AccessibilitySearchEntry {
  id: string;
  labelKey: string;
  labelFallback: string;
  /** Extra English terms to match against. */
  keywords: string[];
  iconName: IconName;
  opens: AccessibilitySearchAction;
}

/**
 * The review's actions, then the report's settings. A label is the report's own
 * where that reads alone, so the result reads as the control it stands for.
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
    opens: { kind: "review", start: null },
  },
  {
    id: "autoTag",
    labelKey: "checkAccessibility.fix.tagEverything",
    labelFallback: "Auto-tag",
    keywords: ["tag everything", "tag all pages", "automatic tagging"],
    iconName: "sparkles",
    opens: { kind: "review", start: "untagged", autoTag: true },
  },
  {
    id: "untagged",
    labelKey: "checkAccessibility.fix.untagged",
    labelFallback: "Tag the content",
    keywords: ["untagged", "next untagged", "decorative", "artifact"],
    iconName: "tag",
    opens: { kind: "review", start: "untagged" },
  },
  {
    id: "image",
    labelKey: "checkAccessibility.fix.image",
    labelFallback: "Describe the images",
    keywords: ["alt text", "alternative text", "figure", "image description"],
    iconName: "image",
    opens: { kind: "review", start: "image" },
  },
  {
    id: "heading",
    labelKey: "checkAccessibility.fix.heading",
    labelFallback: "Fix the headings",
    keywords: ["heading level", "skipped heading", "outline"],
    iconName: "table-of-contents",
    opens: { kind: "review", start: "heading" },
  },
  {
    id: "link",
    labelKey: "checkAccessibility.fix.link",
    labelFallback: "Tag the links",
    keywords: ["link description", "hyperlink", "url"],
    iconName: "link",
    opens: { kind: "review", start: "link" },
  },
  {
    id: "formField",
    labelKey: "checkAccessibility.fix.formField",
    labelFallback: "Tag the form fields",
    keywords: ["form", "field name", "tooltip", "input"],
    iconName: "form-input",
    opens: { kind: "review", start: "formField" },
  },
  {
    id: "annotation",
    labelKey: "checkAccessibility.fix.annotation",
    labelFallback: "Describe the annotations",
    keywords: ["comment", "annotation description", "drawing"],
    iconName: "message-square",
    opens: { kind: "review", start: "annotation" },
  },
  {
    id: "readingOrder",
    labelKey: "pdfTextEditor.review.readingOrder.title",
    labelFallback: "Reading order",
    keywords: ["order", "reorder", "sequence", "read aloud"],
    iconName: "list-sort-descending",
    opens: { kind: "review", start: "readingOrder" },
  },
  {
    id: "documentTitle",
    labelKey: "superSearch.accessibility.documentTitle",
    labelFallback: "Set the document title",
    keywords: ["title", "metadata", "display title"],
    iconName: "file-pen",
    opens: { kind: "report", control: "documentTitle" },
  },
  {
    id: "language",
    labelKey: "superSearch.accessibility.language",
    labelFallback: "Set the document language",
    keywords: ["language", "lang", "locale"],
    iconName: "globe",
    opens: { kind: "report", control: "language" },
  },
  {
    id: "conformanceClaim",
    labelKey: "superSearch.accessibility.conformanceClaim",
    labelFallback: "Declare PDF/UA compliance",
    keywords: ["pdf/ua", "conformance", "claim", "compliant"],
    iconName: "shield-check",
    opens: { kind: "report", control: "conformanceClaim" },
  },
  {
    id: "markedTagged",
    labelKey: "checkAccessibility.markedTagged.label",
    labelFallback: "Mark the document as tagged",
    keywords: ["tagged flag", "mark info"],
    iconName: "tags",
    opens: { kind: "report", control: "markedTagged" },
  },
  {
    id: "tabOrder",
    labelKey: "checkAccessibility.fix.tabOrder",
    labelFallback: "Make the tab order follow the tags",
    keywords: ["tab order", "keyboard order", "focus order"],
    iconName: "keyboard",
    opens: { kind: "report", control: "tabOrder" },
  },
  {
    id: "embedFonts",
    labelKey: "checkAccessibility.fix.embedFonts",
    labelFallback: "Embed fonts",
    keywords: ["font", "embedded fonts", "missing fonts", "font embedding"],
    iconName: "type",
    opens: { kind: "report", control: "embedFonts" },
  },
];
