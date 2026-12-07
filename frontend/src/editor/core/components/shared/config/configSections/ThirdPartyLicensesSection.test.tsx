import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { FrontendThirdPartyLicensesSection } from "@editor/components/shared/config/configSections/ThirdPartyLicensesSection";
import { dedupeDependencies } from "@editor/components/shared/config/configSections/licenseDisplay";
import frontendLicenses from "../../../../../../assets/3rdPartyLicenses.json"; // oxlint-disable-line no-restricted-imports -- row expectations must follow the generated asset

const expectedRows = dedupeDependencies(
  (frontendLicenses as { dependencies?: [] }).dependencies ?? [],
);

vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn() },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === "string" ? fallback : key,
  }),
}));

function renderSection() {
  return render(
    <MantineProvider>
      <FrontendThirdPartyLicensesSection />
    </MantineProvider>,
  );
}

describe("third-party licenses layout", () => {
  it("renders the three-column table on wide viewports", () => {
    const { container } = renderSection();

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Module" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Version" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "License" })).toBeTruthy();
    expect(container.querySelectorAll("tbody tr").length).toBeGreaterThan(0);
  });

  it("keeps the searchable table on phones", () => {
    const { container } = renderSection();

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByPlaceholderText("Search dependencies")).toBeTruthy();
    expect(container.querySelectorAll("tbody tr").length).toBe(
      expectedRows.length,
    );
  });

  it("clears the search from the field when nothing matches", () => {
    renderSection();

    const search = screen.getByPlaceholderText(
      "Search dependencies",
    ) as HTMLInputElement;
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

    fireEvent.change(search, { target: { value: "zzz-no-such-dependency" } });

    expect(screen.getByText("No matching dependencies.")).toBeTruthy();
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(search.parentElement?.contains(clear)).toBe(true);

    fireEvent.click(clear);

    expect(search.value).toBe("");
    expect(screen.queryByText("No matching dependencies.")).toBeNull();
  });

  it("renders the version column instead of clipping it", () => {
    const { container } = renderSection();

    const versionHeader = screen.getByRole("columnheader", { name: "Version" });
    expect(versionHeader).toBeTruthy();
    const first = [...expectedRows].sort((a, b) =>
      (a.moduleName || "").localeCompare(b.moduleName || ""),
    )[0];
    const versionCell = container.querySelector("tbody tr td:nth-child(2)");
    expect(versionCell?.textContent).toContain(first?.moduleVersion ?? "-");
  });
});
