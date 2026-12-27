import { useSyncExternalStore } from "react";
import type { FileId } from "@editor/types/file";
import type { AccessibilityFixTarget } from "@editor/utils/accessibilityFixes";

/** A field in a breakdown area of the report, named for what it sets. */
export type ReportField =
  | "documentTitle"
  | "language"
  | "conformanceClaim"
  | "markedTagged";

/** An issue's fix button the report can be asked for; it shows only while the issue does. */
export type ReportIssueFix = Extract<
  AccessibilityFixTarget,
  "tabOrder" | "embedFonts"
>;

/** A control in the accessibility report that can be asked for. */
export type ReportControl = ReportField | ReportIssueFix;

const ISSUE_FIXES: ReadonlySet<string> = new Set<ReportIssueFix>([
  "tabOrder",
  "embedFonts",
]);

export function isIssueFix(name: string): name is ReportIssueFix {
  return ISSUE_FIXES.has(name);
}

export interface ReportFocusRequest {
  fileId: FileId;
  control: ReportControl;
}

let current: ReportFocusRequest | null = null;
const listeners = new Set<() => void>();

/**
 * The control asked for, held until the report shows that file's result.
 * Module state, so it can be asked for before the tool opens.
 */
export const reportFocus = {
  get: (): ReportFocusRequest | null => current,
  set(next: ReportFocusRequest | null): void {
    current = next;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useReportFocus(): ReportFocusRequest | null {
  return useSyncExternalStore(
    reportFocus.subscribe,
    reportFocus.get,
    reportFocus.get,
  );
}
