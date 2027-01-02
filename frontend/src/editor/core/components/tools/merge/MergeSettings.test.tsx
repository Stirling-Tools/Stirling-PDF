// @vitest-environment jsdom
import { describe, expect, test, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import MergeSettings from "@editor/components/tools/merge/MergeSettings";
import { MergeParameters } from "@editor/hooks/tools/merge/useMergeParameters";

// Mock useTranslation with predictable return values
const mockT = vi.fn((key: string) => `mock-${key}`);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: mockT }),
}));

// Wrapper component to provide Mantine context
const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

describe("MergeSettings", () => {
  const defaultParameters: MergeParameters = {
    removeDigitalSignature: false,
    generateBookmarks: false,
    generateTableOfContentsPage: false,
    interleave: false,
    reverseEvenFiles: false,
  };

  const mockOnParameterChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("should render 5 merge option checkboxes", () => {
    render(
      <TestWrapper>
        <MergeSettings
          parameters={defaultParameters}
          onParameterChange={mockOnParameterChange}
        />
      </TestWrapper>,
    );

    // Should render one checkbox for each parameter
    const expectedCheckboxCount = Object.keys(defaultParameters).length;
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(expectedCheckboxCount);
  });

  test("should show correct initial checkbox states based on parameters", () => {
    render(
      <TestWrapper>
        <MergeSettings
          parameters={defaultParameters}
          onParameterChange={mockOnParameterChange}
        />
      </TestWrapper>,
    );

    const checkboxes = screen.getAllByRole("checkbox");

    // All checkboxes should be unchecked initially, and reverseEvenFiles disabled until interleave is enabled
    checkboxes.forEach((checkbox) => {
      expect(checkbox).not.toBeChecked();
    });
    expect(checkboxes[4]).toBeDisabled();
  });

  test("should call onParameterChange with correct parameters when checkboxes are clicked", () => {
    render(
      <TestWrapper>
        <MergeSettings
          parameters={{ ...defaultParameters, interleave: true }}
          onParameterChange={mockOnParameterChange}
        />
      </TestWrapper>,
    );

    const checkboxes = screen.getAllByRole("checkbox");

    // Click the first checkbox (removeDigitalSignature - should toggle from false to true)
    fireEvent.click(checkboxes[0]);
    expect(mockOnParameterChange).toHaveBeenCalledWith(
      "removeDigitalSignature",
      true,
    );

    // Click the second checkbox (generateBookmarks - should toggle from false to true)
    fireEvent.click(checkboxes[1]);
    expect(mockOnParameterChange).toHaveBeenCalledWith(
      "generateBookmarks",
      true,
    );

    // Click the third checkbox (generateTableOfContentsPage - should toggle from false to true)
    fireEvent.click(checkboxes[2]);
    expect(mockOnParameterChange).toHaveBeenCalledWith(
      "generateTableOfContentsPage",
      true,
    );

    // Click the fourth checkbox (interleave - should toggle from true to false)
    fireEvent.click(checkboxes[3]);
    expect(mockOnParameterChange).toHaveBeenCalledWith("interleave", false);

    // Click the fifth checkbox (reverseEvenFiles - enabled when interleave is true)
    expect(checkboxes[4]).not.toBeDisabled();
    fireEvent.click(checkboxes[4]);
    expect(mockOnParameterChange).toHaveBeenCalledWith(
      "reverseEvenFiles",
      true,
    );
  });

  test("should call translation function with correct keys", () => {
    render(
      <TestWrapper>
        <MergeSettings
          parameters={defaultParameters}
          onParameterChange={mockOnParameterChange}
        />
      </TestWrapper>,
    );

    // Verify that translation keys are being called
    expect(mockT).toHaveBeenCalledWith(
      "merge.removeDigitalSignature.label",
      "Remove digital signature in the merged file?",
    );
    expect(mockT).toHaveBeenCalledWith(
      "merge.generateBookmarks.label",
      "Add a bookmark for each file",
    );
    expect(mockT).toHaveBeenCalledWith(
      "merge.generateTableOfContentsPage.label",
      "Add a contents page listing each file",
    );
    expect(mockT).toHaveBeenCalledWith(
      "merge.interleave.label",
      "Alternate pages between files (interleave)",
    );
    expect(mockT).toHaveBeenCalledWith(
      "merge.reverseEvenFiles.label",
      "Reverse every second file (duplex scan)",
    );
  });
});
