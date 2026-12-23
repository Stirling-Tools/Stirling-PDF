// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import RustThirdPartyLicensesCard from "@editor/components/shared/config/configSections/RustThirdPartyLicensesCard";
import { dedupeDependencies } from "@editor/components/shared/config/configSections/licenseDisplay";
import rustLicenses from "../../../../../../assets/3rdPartyRustLicenses.json"; // oxlint-disable-line no-restricted-imports -- row expectations follow the generated asset

const expectedRows = dedupeDependencies(
  (rustLicenses as { dependencies?: [] }).dependencies ?? [],
);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) =>
      typeof fallback === "string"
        ? fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
            String(options?.[name] ?? ""),
          )
        : key,
  }),
}));

function renderCard() {
  return render(
    <MantineProvider>
      <RustThirdPartyLicensesCard />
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
      within(table).queryByRole("columnheader", { name: /Links/ }),
    ).toBeNull();

    const rows = table.querySelectorAll("tbody tr[data-row-key]");
    expect(rows.length).toBe(expectedRows.length);
    expect(rows[0]?.textContent).toContain(expectedRows[0]?.moduleName);
    expect(
      within(rows[0] as HTMLElement).getByRole("link", {
        name: `Project for ${expectedRows[0]?.moduleName}`,
      }),
    ).toBeTruthy();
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
    const versionOrder = () =>
      Array.from(table.querySelectorAll("tbody tr[data-row-key]"), (row) =>
        (row.querySelectorAll("td")[1]?.textContent ?? "").trim(),
      );
    const compareVersions = new Intl.Collator("en-US", {
      numeric: true,
      sensitivity: "base",
    }).compare;
    const expectedAscendingVersions = expectedRows
      .map((dependency) => dependency.moduleVersion ?? "")
      .sort(compareVersions);
    const versionHeader = within(table).getByRole("columnheader", {
      name: /Version/,
    });
    expect(versionHeader.getAttribute("aria-sort")).toBe("none");

    fireEvent.click(within(versionHeader).getByRole("button"));
    expect(versionHeader.getAttribute("aria-sort")).toBe("ascending");
    expect(versionOrder()).toEqual(expectedAscendingVersions);

    fireEvent.click(within(versionHeader).getByRole("button"));
    expect(versionHeader.getAttribute("aria-sort")).toBe("descending");
    expect(versionOrder()).toEqual([...expectedAscendingVersions].reverse());
  });
});
