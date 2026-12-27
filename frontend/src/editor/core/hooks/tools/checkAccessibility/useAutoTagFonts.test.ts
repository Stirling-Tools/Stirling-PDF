import { describe, expect, it } from "vitest";
import { reportedUnembeddedFonts } from "@editor/hooks/tools/checkAccessibility/useAutoTagFonts";
import type {
  AccessibilityIssue,
  AccessibilityReport,
  AccessibilityReportEntry,
} from "@editor/types/checkAccessibility";
import type { FileId } from "@editor/types/file";

const FILE = "file-1" as FileId;
const OTHER = "file-2" as FileId;

const FONT_ISSUE: AccessibilityIssue = {
  specification: "PDF/UA-1",
  clause: "7.21.4.1",
  testNumber: "1",
  message: "The font program is not embedded",
  severity: "error",
  occurrences: 1,
  autoFixable: false,
};

function entry(
  fileId: FileId,
  issues: AccessibilityIssue[] | null,
): AccessibilityReportEntry {
  return {
    fileId,
    fileName: "a.pdf",
    report: issues && ({ issues } as unknown as AccessibilityReport),
    error: issues ? null : "Could not read the file",
  };
}

const IDLE = {
  results: [],
  isLoading: false,
  errorMessage: null,
  endpointEnabled: true,
};

describe("reportedUnembeddedFonts", () => {
  it("finds fonts to embed when the file's report raises them", () => {
    const results = [entry(FILE, [FONT_ISSUE])];
    expect(reportedUnembeddedFonts(FILE, { ...IDLE, results })).toBe(true);
  });

  it("finds none in a report without the issue, or a file it could not read", () => {
    expect(
      reportedUnembeddedFonts(FILE, { ...IDLE, results: [entry(FILE, [])] }),
    ).toBe(false);
    expect(
      reportedUnembeddedFonts(FILE, { ...IDLE, results: [entry(FILE, null)] }),
    ).toBe(false);
  });

  it("waits while the check has yet to start or reach the file", () => {
    expect(reportedUnembeddedFonts(FILE, IDLE)).toBeNull();
    expect(
      reportedUnembeddedFonts(FILE, {
        ...IDLE,
        isLoading: true,
        results: [entry(OTHER, [FONT_ISSUE])],
      }),
    ).toBeNull();
    expect(
      reportedUnembeddedFonts(FILE, { ...IDLE, endpointEnabled: null }),
    ).toBeNull();
  });

  it("finds none once no report for the file is coming", () => {
    expect(
      reportedUnembeddedFonts(FILE, { ...IDLE, endpointEnabled: false }),
    ).toBe(false);
    expect(
      reportedUnembeddedFonts(FILE, {
        ...IDLE,
        results: [entry(OTHER, [FONT_ISSUE])],
      }),
    ).toBe(false);
    expect(
      reportedUnembeddedFonts(FILE, {
        ...IDLE,
        errorMessage: "No file loaded",
      }),
    ).toBe(false);
  });
});
