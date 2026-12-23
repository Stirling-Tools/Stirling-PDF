import { describe, expect, it } from "vitest";
// oxlint-disable-next-line no-restricted-imports -- scripts have no alias for this local helper
import {
  buildRustLicenseReport,
  findRustLicenseWarnings,
  isAllowedLicenseExpression,
  type CargoMetadata,
} from "./generate-rust-licenses.mts";

function metadata(packages: CargoMetadata["packages"]): CargoMetadata {
  return { packages };
}

describe("buildRustLicenseReport", () => {
  it("includes only registry crates, deduplicates, and sorts deterministically", () => {
    const report = buildRustLicenseReport([
      metadata([
        {
          name: "zeta",
          version: "2.0.0",
          license: "MIT",
          repository: "git+https://github.com/acme/zeta.git",
          source: "registry+https://github.com/rust-lang/crates.io-index",
        },
        {
          name: "stirling-pdf",
          version: "0.1.0",
          license: "",
          source: null,
        },
        {
          name: "alpha",
          version: "1.0.0",
          license: "MIT OR Apache-2.0",
          homepage: "https://example.com/alpha",
          source: "registry+https://github.com/rust-lang/crates.io-index",
        },
      ]),
      metadata([
        {
          name: "alpha",
          version: "1.0.0",
          license: "MIT OR Apache-2.0",
          homepage: "https://example.com/alpha",
          source: "registry+https://github.com/rust-lang/crates.io-index",
        },
        {
          name: "alpha",
          version: "0.9.0",
          license: "Apache-2.0",
          source: "registry+https://github.com/rust-lang/crates.io-index",
        },
      ]),
    ]);

    expect(report.dependencies).toEqual([
      {
        moduleName: "alpha",
        moduleUrl: "https://crates.io/crates/alpha",
        moduleVersion: "0.9.0",
        moduleLicense: "Apache-2.0",
        moduleLicenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
      },
      {
        moduleName: "alpha",
        moduleUrl: "https://example.com/alpha",
        moduleVersion: "1.0.0",
        moduleLicense: "MIT OR Apache-2.0",
        moduleLicenseUrl: "https://opensource.org/licenses/MIT",
      },
      {
        moduleName: "zeta",
        moduleUrl: "https://github.com/acme/zeta",
        moduleVersion: "2.0.0",
        moduleLicense: "MIT",
        moduleLicenseUrl: "https://opensource.org/licenses/MIT",
      },
    ]);
  });
});

describe("source identity", () => {
  it("keeps same name and version from distinct sources through validation", () => {
    const report = buildRustLicenseReport([
      metadata([
        {
          name: "dual-crate",
          version: "1.0.0",
          license: "MIT",
          repository: "https://example.com/registry",
          source: "registry+https://github.com/rust-lang/crates.io-index",
        },
      ]),
      metadata([
        {
          name: "dual-crate",
          version: "1.0.0",
          license: "GPL-3.0-only",
          repository: "https://example.com/git",
          source: "git+https://example.com/git/dual-crate?rev=deadbeef",
        },
      ]),
    ]);

    expect(report.dependencies).toHaveLength(2);
    expect(
      report.dependencies.map((dependency) => dependency.moduleLicense).sort(),
    ).toEqual(["GPL-3.0-only", "MIT"]);
    expect(findRustLicenseWarnings(report)).toEqual([
      expect.objectContaining({
        licenseType: "GPL-3.0-only",
        packageCount: 1,
      }),
    ]);
  });
});

describe("isAllowedLicenseExpression", () => {
  it("accepts allowlisted SPDX expressions and OR alternatives", () => {
    expect(isAllowedLicenseExpression("MIT OR Apache-2.0")).toBe(true);
    expect(isAllowedLicenseExpression("MIT/Apache-2.0")).toBe(true);
    expect(
      isAllowedLicenseExpression("MIT OR Apache-2.0 OR LGPL-2.1-or-later"),
    ).toBe(true);
    expect(isAllowedLicenseExpression("Apache-2.0 WITH LLVM-exception")).toBe(
      true,
    );
    expect(
      isAllowedLicenseExpression("(MIT OR Apache-2.0) AND Unicode-3.0"),
    ).toBe(true);
  });

  it("uses a supplied policy instead of the committed allowlist", () => {
    expect(
      isAllowedLicenseExpression("GPL-3.0-only", {
        allowedLicenses: ["GPL-3.0-only"],
        allowedExceptions: [],
      }),
    ).toBe(true);
    expect(
      isAllowedLicenseExpression("MIT", {
        allowedLicenses: [],
        allowedExceptions: [],
      }),
    ).toBe(false);
  });

  it("rejects AND expressions with a disallowed operand and unknown licenses", () => {
    expect(isAllowedLicenseExpression("GPL-3.0-only")).toBe(false);
    expect(isAllowedLicenseExpression("MIT AND GPL-3.0-only")).toBe(false);
    expect(isAllowedLicenseExpression("MIT OR GPL-3.0-only")).toBe(true);
    expect(
      isAllowedLicenseExpression("Apache-2.0 WITH Unknown-exception"),
    ).toBe(false);
    expect(isAllowedLicenseExpression("Unknown")).toBe(false);
    expect(isAllowedLicenseExpression("(MIT")).toBe(false);
  });
});

describe("findRustLicenseWarnings", () => {
  it("groups disallowed licenses and lists affected crates", () => {
    const warnings = findRustLicenseWarnings(
      buildRustLicenseReport([
        metadata([
          {
            name: "copyleft-crate",
            version: "1.0.0",
            license: "GPL-3.0-only",
            repository: "https://example.com/copyleft",
            source: "registry+https://github.com/rust-lang/crates.io-index",
          },
          {
            name: "allowed-crate",
            version: "1.0.0",
            license: "MIT OR Apache-2.0",
            source: "registry+https://github.com/rust-lang/crates.io-index",
          },
        ]),
      ]),
    );

    expect(warnings).toEqual([
      {
        message:
          'Rust license "GPL-3.0-only" is not on the allowlist (1 crate: copyleft-crate@1.0.0)',
        licenseType: "GPL-3.0-only",
        reason: "License expression is not on the Cargo/Rust allowlist",
        packageCount: 1,
        affectedDependencies: [
          {
            name: "copyleft-crate",
            version: "1.0.0",
            url: "https://example.com/copyleft",
          },
        ],
      },
    ]);
  });

  it("returns no warnings for allowlisted dependencies", () => {
    const warnings = findRustLicenseWarnings(
      buildRustLicenseReport([
        metadata([
          {
            name: "allowed-crate",
            version: "1.0.0",
            license: "MIT OR Apache-2.0",
            source: "registry+https://github.com/rust-lang/crates.io-index",
          },
        ]),
      ]),
    );

    expect(warnings).toEqual([]);
  });
});
