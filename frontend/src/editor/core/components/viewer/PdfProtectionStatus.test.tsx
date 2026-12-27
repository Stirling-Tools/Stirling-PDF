// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfProtectionStatus } from "@editor/components/viewer/PdfProtectionStatus";
import { createStirlingFile } from "@editor/types/fileContext";
import {
  pdfFile,
  rememberSessionPassword,
} from "@editor/tests/utils/protectedPdfFixtures";
import {
  turnPurviewOff,
  turnPurviewOn,
} from "@editor/tests/utils/purviewSwitch";

vi.mock("@editor/services/apiClient", () => ({
  default: { post: vi.fn(), get: vi.fn() },
}));
vi.mock("@editor/contexts/FileContext", () => ({
  useFileActions: () => ({ actions: {} }),
}));
vi.mock("@editor/contexts/ToolWorkflowContext", () => ({
  useToolWorkflowActions: () => ({ handleToolSelect: vi.fn() }),
}));
vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

function show() {
  const file = createStirlingFile(pdfFile("%PDF-1.7 locked"));
  rememberSessionPassword(file, "secret");
  render(
    <MantineProvider>
      <PdfProtectionStatus file={file} />
    </MantineProvider>,
  );
}

afterEach(turnPurviewOff);

describe("PdfProtectionStatus on a password-protected PDF", () => {
  it("keeps the original line and dialog with Purview off", async () => {
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Protected PDF");
    fireEvent.click(screen.getByText("Manage protection"));
    expect(await screen.findByText("Password to open")).toBeInTheDocument();
    expect(screen.queryByTestId("protection-bar")).toBeNull();
    expect(screen.queryByTestId("protection-modal")).toBeNull();
  });

  it("shows the shared protection bar with Purview on", async () => {
    await turnPurviewOn();
    show();
    expect(await screen.findByTestId("protection-bar")).toBeInTheDocument();
  });
});
