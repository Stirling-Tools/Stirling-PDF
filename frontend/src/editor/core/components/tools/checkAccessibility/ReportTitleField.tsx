import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@editor/ui/Input";
import { useRevealedControl } from "@editor/hooks/tools/checkAccessibility/useReportReveal";
import type { FileId } from "@editor/types/file";
import type { AccessibilityReport } from "@editor/types/checkAccessibility";
import { isImeComposing } from "@editor/utils/imeComposition";
import {
  reviewDocumentTitle,
  useReviewDocumentTitle,
  type ReviewDocumentTitleState,
} from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";

interface ShownTitle {
  title: string | null;
  editable: boolean;
}

/**
 * The document title, set from the report. Shows the review's while the review
 * has the file open (unsaved edits included), else the checked file's. A title
 * set here opens the file in the review, which applies it, with the setting
 * that has readers show it, as an undoable step.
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
  if (requested?.fileId === fileId && requested.title !== null) {
    return { title: requested.title, editable: true };
  }
  if (open?.fileId === fileId) return open;
  return {
    title: report.summary.title ?? null,
    editable: !report.summary.encrypted,
  };
}

/** Sets a changed title on blur or Enter. */
function TitleInput({
  shown: { title, editable },
  onSet,
}: {
  shown: ShownTitle;
  onSet: (title: string) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(title ?? "");
  const [syncedTitle, setSyncedTitle] = useState(title);
  if (title !== syncedTitle) {
    setSyncedTitle(title);
    setDraft(title ?? "");
  }
  const commitDraft = () => {
    const value = draft.trim();
    if (editable && value !== "" && value !== title) onSet(value);
    else setDraft(title ?? "");
  };
  const label = t("checkAccessibility.title.label", "Title");
  const revealRef = useRevealedControl<HTMLDivElement>("documentTitle");
  return (
    <>
      <div ref={revealRef}>
        <Input
          inputSize="sm"
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (event.key === "Enter") commitDraft();
          }}
          placeholder={label}
          aria-label={label}
          disabled={!editable}
          data-testid="a11y-report-title"
        />
      </div>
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
