import { describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import AddPageNumbersSettings from "@editor/components/tools/addPageNumbers/AddPageNumbersSettings";
import { defaultParameters } from "@editor/components/tools/addPageNumbers/useAddPageNumbersParameters";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
  Trans: ({ defaults }: { defaults?: string }) => <>{defaults}</>,
}));

vi.mock(
  "@editor/components/tools/addPageNumbers/PageNumberPreview",
  () => ({
    default: () => null,
  }),
);

const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

describe("AddPageNumbersSettings", () => {
  test("zero-padding stays enabled for numeric page numbers", () => {
    render(
      <TestWrapper>
        <AddPageNumbersSettings
          parameters={defaultParameters}
          onParameterChange={vi.fn()}
        />
      </TestWrapper>,
    );

    expect(screen.getByLabelText("Zero-pad")).toBeEnabled();
  });

  test.each(["roman-lowercase", "alpha-uppercase"] as const)(
    "zero-padding is disabled for %s page numbers",
    (numberFormat) => {
      render(
        <TestWrapper>
          <AddPageNumbersSettings
            parameters={{ ...defaultParameters, numberFormat }}
            onParameterChange={vi.fn()}
          />
        </TestWrapper>,
      );

      expect(screen.getByLabelText("Zero-pad")).toBeDisabled();
    },
  );

  test.each([
    ["roman-uppercase", "Roman uppercase (I, II, III)"],
    ["alpha-lowercase", "Alphabetic lowercase (a, b, c)"],
  ] as const)("shows the selected %s format", (numberFormat, label) => {
    render(
      <TestWrapper>
        <AddPageNumbersSettings
          parameters={{ ...defaultParameters, numberFormat }}
          onParameterChange={vi.fn()}
        />
      </TestWrapper>,
    );

    expect(screen.getByDisplayValue(label)).toBeInTheDocument();
  });
});
