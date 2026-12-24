// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { LegalDocumentModal } from "@processor/components/procurement/ProcurementExtras";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@processor/api/procurement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@processor/api/procurement")>()),
  fetchLegalDocument: vi.fn(async () => ({
    docId: "eula",
    version: "1.1.0",
    versionLabel: "EULA v1.1.0",
    displayName: "Stirling EULA & Commercial Terms",
    effectiveDate: "2026-12-24",
    status: "final",
    markdown: "See the [plans page](https://www.stirling.com/pricing).",
  })),
}));

describe("LegalDocumentModal", () => {
  it("opens links in a new tab and shows a final document without the draft badge", async () => {
    render(
      <MantineProvider env="test">
        <LegalDocumentModal docId="eula" onClose={() => {}} />
      </MantineProvider>,
    );
    expect(
      await screen.findByRole("link", { name: "plans page" }),
    ).toHaveAttribute("target", "_blank");
    expect(screen.getByText("EULA v1.1.0")).toBeInTheDocument();
    expect(screen.queryByText("portal.legal.draft")).not.toBeInTheDocument();
  });
});
