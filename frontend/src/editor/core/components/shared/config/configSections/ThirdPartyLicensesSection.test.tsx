// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import apiClient from "@editor/services/apiClient";
import {
  BackendThirdPartyLicensesSection,
  FrontendThirdPartyLicensesSection,
} from "@editor/components/shared/config/configSections/ThirdPartyLicensesSection";
import { dedupeDependencies } from "@editor/components/shared/config/configSections/licenseDisplay";
import frontendLicenses from "../../../../../../assets/3rdPartyLicenses.json"; // oxlint-disable-line no-restricted-imports -- row expectations must follow the generated asset

const expectedRows = dedupeDependencies(
  (frontendLicenses as { dependencies?: [] }).dependencies ?? [],
);

vi.mock("@editor/services/apiClient", () => ({
  default: { get: vi.fn() },
}));

const translate = (key: string, fallback?: string) =>
  typeof fallback === "string" ? fallback : key;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: translate }),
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

  it("opens bundled native license text and keeps generated fallback links", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        dependencies: [
          {
            moduleName: "PDFium",
            moduleLicense: "BSD-3-Clause",
            moduleLicenseText: "PDFium license body",
          },
          {
            moduleName: "com.github.jai-imageio:jai-imageio-core",
            moduleLicense: "BSD-3-Clause",
          },
          {
            moduleName: "bcpkix-jdk18on",
            moduleLicense: "Bouncy Castle Licence",
          },
        ],
      },
    });
    const { container } = render(
      <MantineProvider>
        <BackendThirdPartyLicensesSection />
      </MantineProvider>,
    );

    const viewLicense = await screen.findByRole("button", {
      name: "View license",
    });
    expect(
      screen
        .getAllByRole("link", { name: /Project for/ })
        .map((link) => link.getAttribute("href")),
    ).toEqual(
      expect.arrayContaining([
        "https://pdfium.googlesource.com/pdfium/",
        "https://github.com/jai-imageio/jai-imageio-core",
      ]),
    );
    expect(
      [...container.querySelectorAll("a")].map((link) =>
        link.getAttribute("href"),
      ),
    ).toEqual(
      expect.arrayContaining([
        "https://github.com/jai-imageio/jai-imageio-core/blob/master/LICENSE.txt",
        "https://spdx.org/licenses/BSD-3-Clause.html",
      ]),
    );
    expect(screen.getByText("BouncyCastle").getAttribute("title")).toBe(
      "Bouncy Castle Licence",
    );

    fireEvent.click(viewLicense);
    expect(await screen.findByText("PDFium license body")).toBeTruthy();
  });

  it("hides the license action column when filtered rows have no license text", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        dependencies: [
          {
            moduleName: "PDFium",
            moduleLicense: "BSD-3-Clause",
            moduleLicenseText: "PDFium license body",
          },
          {
            moduleName: "com.github.jai-imageio:jai-imageio-core",
            moduleLicense: "BSD-3-Clause",
          },
        ],
      },
    });
    const { container } = render(
      <MantineProvider>
        <BackendThirdPartyLicensesSection />
      </MantineProvider>,
    );

    expect(
      await screen.findByRole("button", { name: "View license" }),
    ).toBeTruthy();
    const search = screen.getByPlaceholderText("Search dependencies");
    fireEvent.change(search, { target: { value: "jai-imageio" } });
    expect(screen.queryByRole("button", { name: "View license" })).toBeNull();
    let rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelectorAll("td")).toHaveLength(4);

    fireEvent.change(search, { target: { value: "" } });
    rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    expect(
      [...rows].every((row) => row.querySelectorAll("td").length === 5),
    ).toBe(true);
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
