// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import DesktopThirdPartyLicensesCard from "@editor/components/shared/config/configSections/DesktopThirdPartyLicensesCard";
import { dedupeDependencies } from "@editor/components/shared/config/configSections/licenseDisplay";
import rustLicenses from "../../../../../../assets/3rdPartyRustLicenses.json"; // oxlint-disable-line no-restricted-imports -- row expectations follow the generated asset

const expectedRows = dedupeDependencies(
  (rustLicenses as { dependencies?: [] }).dependencies ?? [],
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      typeof fallback === "string" ? fallback : key,
  }),
}));

function renderCard() {
  return render(
    <MantineProvider>
      <DesktopThirdPartyLicensesCard />
    </MantineProvider>,
  );
}

function openCard() {
  renderCard();
  fireEvent.click(screen.getByRole("button", { name: "Desktop Licenses" }));
  const table = screen.getByRole("table");
  return table;
}

describe("desktop third party licenses table", () => {
  it("opens from its settings card and renders the Rust dependency rows", () => {
    const table = openCard();

    expect(
      within(table).getByRole("columnheader", { name: /Module/ }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: /Version/ }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: /License/ }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("columnheader", { name: /Links/ }),
    ).toBeTruthy();

    const rows = table.querySelectorAll("tbody tr[data-row-key]");
    expect(rows.length).toBe(expectedRows.length);
    expect(rows[0]?.textContent).toContain(expectedRows[0]?.moduleName);
  });

  it("filters by crate name and clears the search", () => {
    const table = openCard();
    const search = screen.getByPlaceholderText("Search dependencies");
    const initialCount = table.querySelectorAll(
      "tbody tr[data-row-key]",
    ).length;

    fireEvent.change(search, { target: { value: "serde" } });

    const filteredRows = table.querySelectorAll("tbody tr[data-row-key]");
    expect(filteredRows.length).toBeGreaterThan(0);
    expect(filteredRows.length).toBeLessThan(initialCount);
    for (const row of filteredRows) {
      expect(row.textContent?.toLowerCase()).toContain("serde");
    }

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect((search as HTMLInputElement).value).toBe("");
    expect(table.querySelectorAll("tbody tr[data-row-key]").length).toBe(
      initialCount,
    );
  });

  it("sorts TanStack columns when a header is clicked", () => {
    const table = openCard();
    const versionHeader = within(table).getByRole("columnheader", {
      name: /Version/,
    });
    expect(versionHeader.getAttribute("aria-sort")).toBe("none");

    fireEvent.click(within(versionHeader).getByRole("button"));
    expect(versionHeader.getAttribute("aria-sort")).toBe("ascending");

    fireEvent.click(within(versionHeader).getByRole("button"));
    expect(versionHeader.getAttribute("aria-sort")).toBe("descending");
  });
});
