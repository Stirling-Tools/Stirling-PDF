// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccessibilityFixContext,
  IssueFixButton,
  UntaggedContentContext,
} from "@editor/components/tools/checkAccessibility/AccessibilityFix";
import {
  TabOrderContext,
  type CheckedFileTabOrder,
} from "@editor/hooks/tools/checkAccessibility/useTabOrderControl";
import { reviewTabOrder } from "@editor/tools/pdfTextEditor/store/reviewTabOrder";
import {
  DocumentTitleContext,
  type CheckedFileTitle,
} from "@editor/hooks/tools/checkAccessibility/useDocumentTitleFix";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import {
  FontEmbeddingContext,
  type CheckedFileFonts,
} from "@editor/hooks/tools/checkAccessibility/useFontEmbeddingFix";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";
import type { AccessibilityIssue } from "@editor/types/checkAccessibility";
import type { FileId } from "@editor/types/file";

function issue(clause: string, testNumber: string): AccessibilityIssue {
  return {
    specification: "PDF/UA-1",
    clause,
    testNumber,
    message: "",
    severity: "error",
    occurrences: 1,
    autoFixable: false,
  };
}

const NOT_MARKED = issue("6.2", "1");
const UNTAGGED = issue("7.1", "3");
const TAB_ORDER = issue("7.18.3", "1");
const TITLE_NOT_DISPLAYED = issue("7.1", "10");
const FONT_NOT_EMBEDDED = issue("7.21.4.1", "1");
const CHECKED = "checked" as FileId;

afterEach(() => {
  cleanup();
  reviewTabOrder.set(null);
  reviewDocumentTitle.set({ open: null, requested: null });
  reviewFontEmbedding.set({ open: null, requested: null });
});

function renderFix(target: AccessibilityIssue, untaggedLeft: boolean) {
  render(
    <MantineProvider env="test">
      <AccessibilityFixContext.Provider value={vi.fn()}>
        <UntaggedContentContext.Provider value={untaggedLeft}>
          <IssueFixButton issue={target} />
        </UntaggedContentContext.Provider>
      </AccessibilityFixContext.Provider>
    </MantineProvider>,
  );
  return screen.getByTestId("a11y-fix-issue");
}

describe("IssueFixButton", () => {
  it("warns beside Mark as tagged while content is still untagged", () => {
    const button = renderFix(NOT_MARKED, true);
    const caution = screen.getByTestId("a11y-fix-caution");
    expect(caution).toHaveTextContent(
      "checkAccessibility.fix.markedTaggedUntagged",
    );
    expect(button).toHaveAttribute("aria-describedby", caution.id);
  });

  it("marks as tagged without a warning once everything is tagged", () => {
    const button = renderFix(NOT_MARKED, false);
    expect(screen.queryByTestId("a11y-fix-caution")).toBeNull();
    expect(button).not.toHaveAttribute("aria-describedby");
  });

  it("keeps the warning to the tagged flag's fix", () => {
    renderFix(UNTAGGED, true);
    expect(screen.queryByTestId("a11y-fix-caution")).toBeNull();
  });
});

describe("IssueFixButton for the tab order", () => {
  function renderTabOrderFix(): CheckedFileTabOrder {
    const file: CheckedFileTabOrder = {
      fileId: CHECKED,
      followsStructure: false,
      editable: true,
      request: vi.fn(),
    };
    render(
      <MantineProvider env="test">
        <AccessibilityFixContext.Provider value={vi.fn()}>
          <TabOrderContext.Provider value={file}>
            <IssueFixButton issue={TAB_ORDER} />
          </TabOrderContext.Provider>
        </AccessibilityFixContext.Provider>
      </MantineProvider>,
    );
    return file;
  }

  it("asks the review to make the tab order follow the tags", () => {
    const file = renderTabOrderFix();
    fireEvent.click(screen.getByTestId("a11y-fix-issue"));
    expect(file.request).toHaveBeenCalled();
  });

  it("sets it in the review while the review has the file open", () => {
    const set = vi.fn();
    reviewTabOrder.set({
      fileId: CHECKED,
      followsStructure: false,
      editable: true,
      set,
    });
    const file = renderTabOrderFix();
    fireEvent.click(screen.getByTestId("a11y-fix-issue"));
    expect(set).toHaveBeenCalled();
    expect(file.request).not.toHaveBeenCalled();
  });

  it("shows the review's unsaved tab order as done", () => {
    reviewTabOrder.set({
      fileId: CHECKED,
      followsStructure: true,
      editable: true,
      set: vi.fn(),
    });
    renderTabOrderFix();
    const button = screen.getByTestId("a11y-fix-issue");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("checkAccessibility.fix.tabOrderDone");
  });
});

describe("IssueFixButton for the title", () => {
  function renderTitleFix(title: string | null): CheckedFileTitle {
    const file: CheckedFileTitle = {
      fileId: CHECKED,
      title,
      editable: true,
      request: vi.fn(),
    };
    render(
      <MantineProvider env="test">
        <AccessibilityFixContext.Provider value={vi.fn()}>
          <DocumentTitleContext.Provider value={file}>
            <IssueFixButton issue={TITLE_NOT_DISPLAYED} />
          </DocumentTitleContext.Provider>
        </AccessibilityFixContext.Provider>
      </MantineProvider>,
    );
    return file;
  }

  it("asks the review to write the title the file has", () => {
    const file = renderTitleFix("Quarterly report");
    fireEvent.click(screen.getByTestId("a11y-fix-issue"));
    expect(file.request).toHaveBeenCalledWith(null);
  });

  it("offers the fix while only the review has the file's title", () => {
    reviewDocumentTitle.set({
      open: {
        fileId: CHECKED,
        title: "From XMP",
        complete: false,
        editable: true,
      },
    });
    const file = renderTitleFix(null);
    fireEvent.click(screen.getByTestId("a11y-fix-issue"));
    expect(file.request).toHaveBeenCalledWith(null);
  });

  it("shows the review's unsaved title as done", () => {
    reviewDocumentTitle.set({
      open: {
        fileId: CHECKED,
        title: "Report",
        complete: true,
        editable: true,
      },
    });
    renderTitleFix("Report");
    const button = screen.getByTestId("a11y-fix-issue");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(
      "checkAccessibility.fix.documentTitleDone",
    );
  });

  it("offers nothing for a file with no title at all", () => {
    renderTitleFix(null);
    expect(screen.queryByTestId("a11y-fix-issue")).toBeNull();
  });
});

describe("IssueFixButton for unembedded fonts", () => {
  function renderFontsFix(): CheckedFileFonts {
    const file: CheckedFileFonts = {
      fileId: CHECKED,
      editable: true,
      request: vi.fn(),
    };
    render(
      <MantineProvider env="test">
        <AccessibilityFixContext.Provider value={vi.fn()}>
          <FontEmbeddingContext.Provider value={file}>
            <IssueFixButton issue={FONT_NOT_EMBEDDED} />
          </FontEmbeddingContext.Provider>
        </AccessibilityFixContext.Provider>
      </MantineProvider>,
    );
    return file;
  }

  function openInReview(open: { unsaved: boolean; running: boolean }) {
    reviewFontEmbedding.set({
      open: { fileId: CHECKED, editable: true, ...open },
    });
  }

  it("asks the review to embed the fonts", () => {
    const file = renderFontsFix();
    const button = screen.getByTestId("a11y-fix-issue");
    expect(button).toHaveTextContent("checkAccessibility.fix.embedFonts");
    fireEvent.click(button);
    expect(file.request).toHaveBeenCalled();
  });

  it("waits while the review has unsaved edits, saying why to keyboard users", () => {
    openInReview({ unsaved: true, running: false });
    const file = renderFontsFix();
    const button = screen.getByTestId("a11y-fix-issue");
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(
      "checkAccessibility.fix.embedFontsSaveFirst",
    );
    fireEvent.click(button);
    expect(file.request).not.toHaveBeenCalled();
  });

  it("shows the embedding while it runs", () => {
    openInReview({ unsaved: false, running: true });
    renderFontsFix();
    const button = screen.getByTestId("a11y-fix-issue");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("checkAccessibility.fix.embeddingFonts");
  });

  it("offers nothing where the report cannot have fonts embedded", () => {
    render(
      <MantineProvider env="test">
        <AccessibilityFixContext.Provider value={vi.fn()}>
          <IssueFixButton issue={FONT_NOT_EMBEDDED} />
        </AccessibilityFixContext.Provider>
      </MantineProvider>,
    );
    expect(screen.queryByTestId("a11y-fix-issue")).toBeNull();
  });
});
