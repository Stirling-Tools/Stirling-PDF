import { describe, expect, it } from "vitest";
import {
  addFeedbackReport,
  readFeedbackReport,
} from "@editor/utils/feedbackReport";

const PAGE = "https://example.com/app/feedback";

describe("feedbackReport", () => {
  it("reads back the report a link carries", () => {
    const report = {
      appVersion: "3.6.1",
      serverVersion: "3.5.0",
      tool: "compress",
      view: "custom:compareWorkbenchView",
    };
    const url = new URL(addFeedbackReport(PAGE, report));
    expect(readFeedbackReport(url.search)).toEqual(report);
  });

  it("leaves unknown details out of the link and keeps its own query", () => {
    expect(
      addFeedbackReport(`${PAGE}?ref=a`, {
        appVersion: "3.6.1",
        serverVersion: undefined,
      }),
    ).toBe(`${PAGE}?ref=a&appVersion=3.6.1`);
  });

  it("drops unknown keys and cuts long values from a hand-written link", () => {
    expect(
      readFeedbackReport(`?email=a@example.com&tool=${"x".repeat(5000)}`),
    ).toEqual({ tool: "x".repeat(100) });
  });
});
