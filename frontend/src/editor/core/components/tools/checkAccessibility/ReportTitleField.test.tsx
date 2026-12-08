import { MantineProvider } from "@mantine/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportTitleField } from "@editor/components/tools/checkAccessibility/ReportTitleField";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import type {
  AccessibilityIssue,
  AccessibilityReport,
  AccessibilitySummary,
} from "@editor/types/checkAccessibility";
import type { FileId } from "@editor/types/file";

const CHECKED = "checked" as FileId;

const NO_XMP_TITLE: AccessibilityIssue = {
  clause: "7.1",
  testNumber: "9",
  specification: "PDF/UA-1",
  message: "",
  severity: "error",
  occurrences: 1,
  autoFixable: false,
};

function report(
  summary: Partial<AccessibilitySummary> = {},
  issues: AccessibilityIssue[] = [],
): AccessibilityReport {
  return {
    profile: "PDF/UA-1",
    tagged: true,
    declaresConformance: false,
    passesAutomatedChecks: false,
    issues,
    humanChecks: [],
    automaticallyFixable: 0,
    needsInput: 0,
    figuresNeedingDescription: [],
    summary: {
      pages: 1,
      hasTitle: true,
      title: "Report",
      displaysDocTitle: true,
      hasLanguage: true,
      allFontsEmbedded: true,
      unembeddedFonts: 0,
      figures: 0,
      encrypted: false,
      ...summary,
    },
  };
}

function renderField(checked: AccessibilityReport) {
  const onOpenInReview = vi.fn();
  render(
    <MantineProvider env="test">
      <ReportTitleField
        fileId={CHECKED}
        report={checked}
        onOpenInReview={onOpenInReview}
      />
    </MantineProvider>,
  );
  return onOpenInReview;
}

const input = () => screen.getByTestId<HTMLInputElement>("a11y-report-title");
const setButton = () => screen.getByTestId("a11y-report-title-set");

afterEach(() => {
  cleanup();
  reviewDocumentTitle.set({ open: null, requested: null });
});

describe("ReportTitleField", () => {
  it("shows the checked file's title, with nothing to set while it is complete", () => {
    renderField(report());
    expect(input().value).toBe("Report");
    expect(setButton()).toBeDisabled();
  });

  it("offers to set the title the file has when readers are not told to show it", () => {
    const onOpenInReview = renderField(report({ displaysDocTitle: false }));
    fireEvent.click(setButton());
    expect(reviewDocumentTitle.get().requested).toEqual({
      fileId: CHECKED,
      title: "Report",
    });
    expect(onOpenInReview).toHaveBeenCalled();
  });

  it("offers to set the title the file has when its metadata lacks it", () => {
    renderField(report({}, [NO_XMP_TITLE]));
    expect(setButton()).toBeEnabled();
  });

  it("asks the review to set a typed title, trimmed", () => {
    renderField(report({ hasTitle: false, title: null }));
    expect(setButton()).toBeDisabled();
    fireEvent.change(input(), { target: { value: "  Annual report  " } });
    fireEvent.click(setButton());
    expect(reviewDocumentTitle.get().requested).toEqual({
      fileId: CHECKED,
      title: "Annual report",
    });
  });

  it("shows the review's unsaved title while the review has the file open", () => {
    renderField(report());
    act(() =>
      reviewDocumentTitle.set({
        open: {
          fileId: CHECKED,
          title: "Unsaved",
          complete: true,
          editable: true,
        },
      }),
    );
    expect(input().value).toBe("Unsaved");
    expect(setButton()).toBeDisabled();
  });

  it("cannot set the title of an encrypted file", () => {
    renderField(report({ encrypted: true, displaysDocTitle: false }));
    expect(input()).toBeDisabled();
    expect(setButton()).toBeDisabled();
  });
});
