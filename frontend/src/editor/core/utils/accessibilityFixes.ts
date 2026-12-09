import type {
  AccessibilityIssue,
  AccessibilityReport,
} from "@editor/types/checkAccessibility";
import type { PdfUaPart } from "@editor/tools/pdfTextEditor/pdfdoc/passes/conformanceClaim";
import { knownRuleKey } from "@editor/utils/accessibilityPlainLanguage";

/**
 * Where the editor fixes a failing rule. Page-scoped targets look from the report's
 * page on; the rest are document settings.
 */
export type AccessibilityFixTarget =
  /** The first item still to tag: text to type or mark decorative, or an image. */
  | "untagged"
  /** The first image still to describe, with its description field focused. */
  | "image"
  /** The first heading the outline flags, so its level can be changed. */
  | "heading"
  /** The first untagged link, with Tag link focused; tagging also writes its description. */
  | "link"
  /** The first form field still to tag or name, with its name focused; naming one tags it too. */
  | "formField"
  /**
   * The first comment still to tag or describe, with its description focused;
   * describing one tags it too. With none left, a link with no description.
   */
  | "annotation"
  /** Flags the document as tagged, an edit that waits for Save like a tag; nothing to go to. */
  | "markedTagged"
  /** Has every page tab in structure order, an edit that waits for Save like a tag; nothing to go to. */
  | "tabOrder";

export const PAGE_SCOPED_TARGETS: ReadonlySet<AccessibilityFixTarget> = new Set(
  ["untagged", "image", "heading", "link", "formField", "annotation"],
);

/**
 * Rule keys (accessibilityPlainLanguage) the editor fixes, by where; a rule absent
 * gets no button.
 */
const FIX_TARGETS: Record<string, AccessibilityFixTarget> = {
  untaggedContent: "untagged",
  figureNoAlt: "image",
  headingSkipped: "heading",
  linkNotTagged: "link",
  linkNoDescription: "link",
  formFieldNotTagged: "formField",
  annotationNotTagged: "annotation",
  annotationNoDescription: "annotation",
  notMarkedTagged: "markedTagged",
  tabOrder: "tabOrder",
};

export function hasUntaggedContent(
  issues: readonly AccessibilityIssue[],
): boolean {
  return issues.some((issue) => fixTargetFor(issue) === "untagged");
}

/** Where the editor fixes `issue`; null when it cannot. */
export function fixTargetFor(
  issue: AccessibilityIssue,
): AccessibilityFixTarget | null {
  const key = knownRuleKey(issue);
  return key ? (FIX_TARGETS[key] ?? null) : null;
}

const TITLE_RULES: ReadonlySet<string> = new Set([
  "noTitle",
  "titleNotDisplayed",
]);

/**
 * True when the report finds the title both where older readers look (Info)
 * and where PDF/UA checks for it, with readers told to show it; else setting
 * the title, even to the one it has, fixes it.
 */
export function reportTitleComplete(report: AccessibilityReport): boolean {
  return (
    report.summary.hasTitle &&
    report.summary.displaysDocTitle &&
    !report.issues.some((issue) => {
      const key = knownRuleKey(issue);
      return key !== null && TITLE_RULES.has(key);
    })
  );
}

/** Rule keys a fresh declaration fixes: it is written under the prefix the standard requires. */
const CLAIM_RULES: ReadonlySet<string> = new Set([
  "noConformanceClaim",
  "conformancePrefix",
]);

/** The PDF/UA part whose declaration fixes `issue`; null when declaring does not. */
export function conformanceClaimFixFor(
  issue: AccessibilityIssue,
): PdfUaPart | null {
  const key = knownRuleKey(issue);
  return key && CLAIM_RULES.has(key) ? profilePart(issue.specification) : null;
}

/** The part a report's profile name, such as "PDF/UA-1", checks against. */
export function profilePart(
  profile: string | null | undefined,
): PdfUaPart | null {
  switch (profile) {
    case "PDF/UA-1":
      return 1;
    case "PDF/UA-2":
      return 2;
    default:
      return null;
  }
}
