const REPORT_KEYS = ["appVersion", "serverVersion", "tool", "view"] as const;

const MAX_VALUE_LENGTH = 100;

/**
 * What a feedback report says about the app it was opened from. It can travel in
 * a link, so it must never hold file names or anything else about the user.
 */
export type FeedbackReport = Partial<
  Record<(typeof REPORT_KEYS)[number], string>
>;

/** Adds the report to an absolute URL, for {@link readFeedbackReport} to read back. */
export function addFeedbackReport(url: string, report: FeedbackReport): string {
  const target = new URL(url);
  for (const key of REPORT_KEYS) {
    const value = report[key];
    if (value) target.searchParams.set(key, value);
  }
  return target.toString();
}

/** Anyone can write the link, so unknown keys are dropped and values cut short. */
export function readFeedbackReport(search: string): FeedbackReport {
  const params = new URLSearchParams(search);
  const report: FeedbackReport = {};
  for (const key of REPORT_KEYS) {
    const value = params.get(key);
    if (value) report[key] = value.slice(0, MAX_VALUE_LENGTH);
  }
  return report;
}
