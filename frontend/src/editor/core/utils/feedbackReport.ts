const REPORT_KEYS = ["appVersion", "serverVersion", "tool", "view"] as const;

/** Fits every version, tool id and view id, but not an email address or a sentence. */
const ID_VALUE = /^[\w.:+-]{1,100}$/;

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

/**
 * Anyone can write the link, so unknown keys and values that are not ids are
 * dropped. Not checked against this build's tools: the app that wrote the link
 * can be another version, with tools this one does not have.
 */
export function readFeedbackReport(search: string): FeedbackReport {
  const params = new URLSearchParams(search);
  const report: FeedbackReport = {};
  for (const key of REPORT_KEYS) {
    const value = params.get(key);
    if (value && ID_VALUE.test(value)) report[key] = value;
  }
  return report;
}
