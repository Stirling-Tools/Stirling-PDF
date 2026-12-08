import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Input } from "@editor/ui/Input";
import type { FileId } from "@editor/types/file";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";
import { reportTitleComplete } from "@editor/utils/accessibilityFixes";
import {
  reviewDocumentTitle,
  useReviewDocumentTitle,
  type ReviewDocumentTitleState,
} from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";

interface ShownTitle {
  title: string | null;
  /** See EditorDocument.documentTitleComplete. */
  complete: boolean;
  editable: boolean;
}

/**
 * The document title, set from the report. Shows the review's while the review
 * has the file open (unsaved edits included), else the checked file's. Setting
 * it opens the file in the review, which applies it, with the setting that has
 * readers show it, as an undoable step.
 */
export function ReportTitleField({
  fileId,
  report,
  onOpenInReview,
}: {
  fileId: FileId;
  report: AccessibilityReport;
  onOpenInReview: () => void;
}) {
  const shown = shownTitle(fileId, report, useReviewDocumentTitle());
  return (
    <TitleInput
      key={shown.title ?? ""}
      shown={shown}
      onSet={(title) => {
        reviewDocumentTitle.set({ requested: { fileId, title } });
        onOpenInReview();
      }}
    />
  );
}

function shownTitle(
  fileId: FileId,
  report: AccessibilityReport,
  { open, requested }: ReviewDocumentTitleState,
): ShownTitle {
  if (requested?.fileId === fileId) {
    return { title: requested.title, complete: true, editable: true };
  }
  if (open?.fileId === fileId) return open;
  return {
    title: report.summary.title ?? null,
    complete: reportTitleComplete(report),
    editable: !report.summary.encrypted,
  };
}

/** Offers to set a title the file lacks somewhere, even the one it shows. */
function TitleInput({
  shown: { title, complete, editable },
  onSet,
}: {
  shown: ShownTitle;
  onSet: (title: string) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(title ?? "");
  const value = draft.trim();
  const settable = editable && value !== "" && (value !== title || !complete);
  const label = t("checkAccessibility.title.label", "Title");
  return (
    <>
      <form
        className="a11y-title-field"
        onSubmit={(event) => {
          event.preventDefault();
          if (settable) onSet(value);
        }}
      >
        <Input
          inputSize="sm"
          className="a11y-title-field__input"
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          placeholder={label}
          aria-label={label}
          disabled={!editable}
          data-testid="a11y-report-title"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!settable}
          data-testid="a11y-report-title-set"
        >
          {t("checkAccessibility.title.set", "Set title")}
        </Button>
      </form>
      {!editable && (
        <p className="a11y-note">
          {t(
            "checkAccessibility.title.locked",
            "This document's title can't be changed here.",
          )}
        </p>
      )}
    </>
  );
}
