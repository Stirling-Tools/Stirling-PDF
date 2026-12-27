import { createContext, useContext, useId, type RefObject } from "react";
import { Tooltip } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import type { AccessibilityIssue } from "@editor/types/checkAccessibility";
import {
  MarkedTaggedCaution,
  useMarkedTagged,
  type MarkedTaggedControl,
} from "@editor/components/tools/checkAccessibility/MarkedTaggedFix";
import {
  useTabOrderControl,
  type TabOrderControl,
} from "@editor/hooks/tools/checkAccessibility/useTabOrderControl";
import {
  useDocumentTitleFix,
  type DocumentTitleFix,
} from "@editor/hooks/tools/checkAccessibility/useDocumentTitleFix";
import { useFontEmbeddingFix } from "@editor/hooks/tools/checkAccessibility/useFontEmbeddingFix";
import {
  reviewMode,
  useReviewMode,
  useReviewing,
} from "@editor/tools/pdfTextEditor/store/reviewMode";
import { isIssueFix } from "@editor/hooks/tools/checkAccessibility/reportFocus";
import { useRevealedControl } from "@editor/hooks/tools/checkAccessibility/useReportReveal";
import {
  PAGE_SCOPED_TARGETS,
  fixTargetFor,
  type AccessibilityFixTarget,
} from "@editor/utils/accessibilityFixes";

/**
 * Opens the checked file in the review at `target`, from a 1-based page (or the
 * first). A null target opens the file without looking for anything to fix.
 */
export type AccessibilityFixFn = (
  target: AccessibilityFixTarget | null,
  page?: number,
) => void;

/** Null where the report cannot hand its file over to a review. */
export const AccessibilityFixContext = createContext<AccessibilityFixFn | null>(
  null,
);

/**
 * The report's main call to action: shows the tagging tool on the page, at what
 * it found to fix, or at the start for a file that passes. While the tool shows,
 * the same button hides it.
 */
export function FixInDocumentButton({
  passing,
  className,
}: {
  passing: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const fix = useContext(AccessibilityFixContext);
  const reviewing = useReviewing();
  if (!fix) return null;
  if (reviewing)
    return (
      <Button
        className={className}
        variant="secondary"
        leftSection={<Icon name="eye-off" size={16} />}
        onClick={() => reviewMode.requestClose()}
        data-testid="a11y-pause-fixing"
      >
        {t("checkAccessibility.fix.hide", "Hide tagging tool")}
      </Button>
    );
  return (
    <Button
      className={className}
      variant="primary"
      leftSection={<Icon name="universal-access" size={16} />}
      // A passing file has nothing to find, and looking reads every page first.
      onClick={() => fix(passing ? null : "untagged")}
      data-testid="a11y-fix-in-document"
    >
      {t("checkAccessibility.fix.show", "Show tagging tool")}
    </Button>
  );
}

/**
 * Tags every page of the file automatically in the review, as one undo step.
 * Shows how far it has got while it runs.
 */
export function TagEverythingButton({
  onTag,
  className,
}: {
  onTag: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { autoTagProgress } = useReviewMode();
  const percent = autoTagProgress
    ? Math.round(
        (autoTagProgress.current / Math.max(1, autoTagProgress.total)) * 100,
      )
    : null;
  return (
    <Tooltip
      multiline
      w={280}
      position="top"
      openDelay={400}
      label={t(
        "pdfTextEditor.inspector.accessibility.tagUntaggedHint",
        "Automatically adds accessibility tags throughout the document. The result is rough: check headings, lists and reading order afterwards.",
      )}
    >
      <Button
        className={className}
        variant="secondary"
        leftSection={<Icon name="sparkles" size={16} />}
        loading={percent !== null}
        disabled={percent !== null}
        onClick={onTag}
        data-testid="a11y-tag-everything"
      >
        {percent === null
          ? t("checkAccessibility.fix.tagEverything", "Auto-tag")
          : t("checkAccessibility.fix.tagging", {
              defaultValue: "Tagging... {{percent}}%",
              percent,
            })}
      </Button>
    </Tooltip>
  );
}

/**
 * Whether the report shown still finds untagged content. Readers that honour the
 * tagged flag read only the tags, so the flag's fix says what it would hide.
 */
export const UntaggedContentContext = createContext(false);

/** The editor's fix for `issue`; nothing when the editor cannot fix it. */
export function IssueFixButton({ issue }: { issue: AccessibilityIssue }) {
  const { t } = useTranslation();
  const fix = useContext(AccessibilityFixContext);
  const untaggedLeft = useContext(UntaggedContentContext);
  const markedTagged = useMarkedTagged();
  const tabOrder = useTabOrderControl();
  const documentTitle = useDocumentTitleFix();
  const cautionId = useId();
  const target = fixTargetFor(issue);
  const revealRef = useRevealedControl<HTMLButtonElement>(
    target && isIssueFix(target) ? target : null,
  );
  if (!fix || !target) return null;
  if (target === "embedFonts") return <EmbedFontsButton ref={revealRef} />;
  const page = PAGE_SCOPED_TARGETS.has(target) ? issue.pages?.[0] : undefined;
  const setting = settingFix(target, markedTagged, tabOrder, documentTitle);
  // A file with no title at all is fixed by typing one into the title field.
  if (target === "documentTitle" && !setting) return null;
  const caution = target === "markedTagged" && untaggedLeft;
  const button = (
    <Button
      size="sm"
      variant="secondary"
      leftSection={
        <Icon name={setting?.done ? "check" : "locate-fixed"} size={14} />
      }
      disabled={setting ? setting.done || !setting.editable : false}
      onClick={() => (setting ? setting.apply() : fix(target, page))}
      aria-describedby={caution ? cautionId : undefined}
      data-testid="a11y-fix-issue"
      data-fix={target}
      ref={revealRef}
    >
      {setting?.done ? doneLabel(t, target) : fixLabel(t, target, page)}
    </Button>
  );
  if (!caution) return button;
  return (
    <div className="a11y-issue__fix">
      {button}
      <MarkedTaggedCaution id={cautionId} testId="a11y-fix-caution" />
    </div>
  );
}

/**
 * Embeds the fonts through the review. It replaces the file, so it waits until
 * the review has nothing unsaved; the report's re-check then clears the issue.
 */
function EmbedFontsButton({
  ref,
}: {
  ref: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation();
  const fonts = useFontEmbeddingFix();
  const reasonId = useId();
  if (!fonts) return null;
  // A disabled button takes no focus, so its reason would reach only a mouse:
  // waiting on a save, the button stays focusable and ignores the click.
  const saveFirst = fonts.unsaved && fonts.editable && !fonts.running;
  const button = (
    <Button
      size="sm"
      variant="secondary"
      leftSection={<Icon name="locate-fixed" size={14} />}
      loading={fonts.running}
      disabled={!fonts.editable || fonts.running}
      data-disabled={saveFirst || undefined}
      aria-disabled={saveFirst || undefined}
      aria-describedby={saveFirst ? reasonId : undefined}
      onClick={saveFirst ? undefined : fonts.apply}
      data-testid="a11y-fix-issue"
      data-fix="embedFonts"
      ref={ref}
    >
      {fonts.running
        ? t("checkAccessibility.fix.embeddingFonts", "Embedding fonts...")
        : t("checkAccessibility.fix.embedFonts", "Embed fonts")}
    </Button>
  );
  if (!saveFirst) return button;
  const reason = t(
    "checkAccessibility.fix.embedFontsSaveFirst",
    "Save your changes first",
  );
  return (
    <>
      <Tooltip
        label={reason}
        events={{ hover: true, focus: true, touch: true }}
      >
        {button}
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </>
  );
}

/** A document-wide setting an issue's fix turns on, as the review or the report has it. */
interface SettingFix {
  done: boolean;
  editable: boolean;
  apply: () => void;
}

function settingFix(
  target: AccessibilityFixTarget,
  markedTagged: MarkedTaggedControl | null,
  tabOrder: TabOrderControl | null,
  documentTitle: DocumentTitleFix | null,
): SettingFix | null {
  if (target === "markedTagged" && markedTagged) {
    return {
      done: markedTagged.marked,
      editable: markedTagged.editable,
      apply: () => markedTagged.set(true),
    };
  }
  if (target === "tabOrder" && tabOrder) {
    return {
      done: tabOrder.followsStructure,
      editable: tabOrder.editable,
      apply: tabOrder.set,
    };
  }
  if (target === "documentTitle") return documentTitle;
  return null;
}

function doneLabel(t: TFunction, target: AccessibilityFixTarget): string {
  if (target === "documentTitle") {
    return t("checkAccessibility.fix.documentTitleDone", "Title fixed");
  }
  if (target === "tabOrder") {
    return t(
      "checkAccessibility.fix.tabOrderDone",
      "Tab order follows the tags",
    );
  }
  return t("checkAccessibility.fix.markedTaggedDone", "Marked as tagged");
}

function fixLabel(
  t: TFunction,
  target: AccessibilityFixTarget,
  page: number | undefined,
): string {
  const onPage = page !== undefined;
  switch (target) {
    case "untagged":
      return onPage
        ? t(
            "checkAccessibility.fix.untaggedOnPage",
            "Tag content on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.untagged", "Tag the content");
    case "image":
      return onPage
        ? t(
            "checkAccessibility.fix.imageOnPage",
            "Describe the image on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.image", "Describe the images");
    case "heading":
      return onPage
        ? t(
            "checkAccessibility.fix.headingOnPage",
            "Fix the heading on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.heading", "Fix the headings");
    case "link":
      return onPage
        ? t(
            "checkAccessibility.fix.linkOnPage",
            "Tag the link on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.link", "Tag the links");
    case "formField":
      return onPage
        ? t(
            "checkAccessibility.fix.formFieldOnPage",
            "Tag the form field on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.formField", "Tag the form fields");
    case "annotation":
      return onPage
        ? t(
            "checkAccessibility.fix.annotationOnPage",
            "Describe the annotation on page {{page}}",
            { page },
          )
        : t("checkAccessibility.fix.annotation", "Describe the annotations");
    case "markedTagged":
      return t(
        "checkAccessibility.fix.markedTagged",
        "Mark the document as tagged",
      );
    case "tabOrder":
      return t(
        "checkAccessibility.fix.tabOrder",
        "Make the tab order follow the tags",
      );
    case "documentTitle":
      return t("checkAccessibility.fix.documentTitle", "Fix the title");
    case "embedFonts":
      return t("checkAccessibility.fix.embedFonts", "Embed fonts");
  }
}
