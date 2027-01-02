// @vitest-environment jsdom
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
  AccessibilityReport,
  AccessibilitySummary,
} from "@editor/types/checkAccessibility";
import type { FileId } from "@editor/types/file";

const CHECKED = "checked" as FileId;

function report(
  summary: Partial<AccessibilitySummary> = {},
): AccessibilityReport {
  return {
    profile: "PDF/UA-1",
    tagged: true,
    declaresConformance: false,
    passesAutomatedChecks: false,
    issues: [],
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

afterEach(() => {
  cleanup();
  reviewDocumentTitle.set({ open: null, requested: null });
});

describe("ReportTitleField", () => {
  it("sets a typed title, trimmed, when the field loses focus", () => {
    const onOpenInReview = renderField(
      report({ hasTitle: false, title: null }),
    );
    fireEvent.change(input(), { target: { value: "  Annual report  " } });
    fireEvent.blur(input());
    expect(reviewDocumentTitle.get().requested).toEqual({
      fileId: CHECKED,
      title: "Annual report",
    });
    expect(onOpenInReview).toHaveBeenCalled();
  });

  it("sets a typed title on Enter", () => {
    renderField(report());
    fireEvent.change(input(), { target: { value: "Annual report" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(reviewDocumentTitle.get().requested?.title).toBe("Annual report");
  });

  it("does not set the title on Enter while IME composition is active", () => {
    renderField(report());
    fireEvent.change(input(), { target: { value: "Annual report" } });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(reviewDocumentTitle.get().requested).toBeNull();
  });

  it.each([
    ["unchanged", "Report"],
    ["empty", "   "],
  ])("sets nothing when the field loses focus %s", (_, typed) => {
    const onOpenInReview = renderField(report());
    fireEvent.change(input(), { target: { value: typed } });
    fireEvent.blur(input());
    expect(reviewDocumentTitle.get().requested).toBeNull();
    expect(onOpenInReview).not.toHaveBeenCalled();
    expect(input().value).toBe("Report");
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
  });

  it("cannot set the title of an encrypted file", () => {
    renderField(report({ encrypted: true }));
    expect(input()).toBeDisabled();
  });
});
