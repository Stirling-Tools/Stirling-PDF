import { useEffect } from "react";
import type { AccessibilityReportEntry } from "@editor/types/checkAccessibility";
import type { FileId } from "@editor/types/file";
import { fixTargetFor } from "@editor/utils/accessibilityFixes";
import {
  reviewMode,
  useReviewMode,
} from "@editor/tools/pdfTextEditor/store/reviewMode";

interface CheckState {
  results: readonly AccessibilityReportEntry[];
  isLoading: boolean;
  errorMessage: string | null;
  endpointEnabled: boolean | null;
}

/**
 * Whether the check found fonts `fileId` does not embed; null while it may
 * still answer. A file the check could not read, or did not cover, has none
 * found: auto-tag then tags it as it is.
 */
export function reportedUnembeddedFonts(
  fileId: FileId,
  { results, isLoading, errorMessage, endpointEnabled }: CheckState,
): boolean | null {
  const entry = results.find((item) => item.fileId === fileId);
  if (entry) {
    return !!entry.report?.issues.some(
      (issue) => fixTargetFor(issue) === "embedFonts",
    );
  }
  // No results and no error is a run that has not started yet.
  const settled =
    endpointEnabled === false ||
    (!isLoading && (results.length > 0 || errorMessage !== null));
  return settled ? false : null;
}

/** Answers an auto-tag request's `embedFonts` from the check. Mount once, in the accessibility tool. */
export function useAutoTagFonts(check: CheckState): void {
  const { startAt } = useReviewMode();
  const { results, isLoading, errorMessage, endpointEnabled } = check;
  useEffect(() => {
    if (!startAt?.autoTag || startAt.embedFonts !== undefined) return;
    const embedFonts = reportedUnembeddedFonts(startAt.fileId, {
      results,
      isLoading,
      errorMessage,
      endpointEnabled,
    });
    if (embedFonts !== null && reviewMode.get().startAt === startAt) {
      reviewMode.set({ startAt: { ...startAt, embedFonts } });
    }
  }, [startAt, results, isLoading, errorMessage, endpointEnabled]);
}
