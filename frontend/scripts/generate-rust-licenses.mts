// Generates the third-party license report for the desktop Rust build from the
// three committed Cargo graphs. Output feeds the desktop-only licenses card so
// Cargo dependency changes are tracked alongside the Gradle and npm reports.
//
// Run: `node scripts/generate-rust-licenses.mts`
//      or `task desktop:licenses:generate` from the repo root.

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface CargoPackage {
  name: string;
  version: string;
  license?: string | null;
  repository?: string | null;
  homepage?: string | null;
  source?: string | null;
}

export interface CargoMetadata {
  packages: CargoPackage[];
}

export interface RustDependency {
  moduleName: string;
  moduleUrl: string;
  moduleVersion: string;
  moduleLicense: string;
  moduleLicenseUrl: string;
}

export interface RustLicenseReport {
  dependencies: RustDependency[];
}

export interface RustLicenseWarning {
  message: string;
  licenseType: string;
  reason: string;
  packageCount: number;
  affectedDependencies: Array<{
    name: string;
    version: string;
    url: string;
  }>;
}

export interface RustLicenseWarningsFile {
  warnings: RustLicenseWarning[];
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const OUTPUT_FILE = path.join(
  REPO_ROOT,
  "frontend",
  "src",
  "assets",
  "3rdPartyRustLicenses.json",
);
const WARNINGS_FILE = path.join(
  REPO_ROOT,
  "build",
  "reports",
  "rust-license-warnings.json",
);

export const CARGO_MANIFESTS = [
  "frontend/src-tauri/Cargo.toml",
  "frontend/src-tauri/provisioner/Cargo.toml",
  "frontend/src-tauri/thumbnail-handler/Cargo.toml",
] as const;

const ALLOWED_LICENSES = new Set(
  [
    "0BSD",
    "Apache-2.0",
    "BSD-1-Clause",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "BSL-1.0",
    "CC0-1.0",
    "CDLA-Permissive-2.0",
    "ISC",
    "MIT",
    "MIT-0",
    "MPL-2.0",
    "Unicode-3.0",
    "Unlicense",
    "Zlib",
  ].map((id) => id.toLowerCase()),
);

const ALLOWED_EXCEPTIONS = new Set(
  ["LLVM-exception"].map((id) => id.toLowerCase()),
);

const LICENSE_URLS: Record<string, string> = {
  "0bsd": "https://opensource.org/licenses/0BSD",
  "apache-2.0": "https://www.apache.org/licenses/LICENSE-2.0",
  "bsd-1-clause": "https://spdx.org/licenses/BSD-1-Clause.html",
  "bsd-2-clause": "https://opensource.org/licenses/BSD-2-Clause",
  "bsd-3-clause": "https://opensource.org/licenses/BSD-3-Clause",
  "bsl-1.0": "https://www.boost.org/LICENSE_1_0.txt",
  "cc0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
  "cdla-permissive-2.0": "https://cdla.dev/permissive-2-0/",
  isc: "https://opensource.org/licenses/ISC",
  "lgpl-2.1-or-later":
    "https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html",
  mit: "https://opensource.org/licenses/MIT",
  "mit-0": "https://opensource.org/licenses/MIT-0",
  "mpl-2.0": "https://www.mozilla.org/en-US/MPL/2.0/",
  "unicode-3.0": "https://www.unicode.org/license.txt",
  unlicense: "https://unlicense.org/",
  zlib: "https://opensource.org/licenses/Zlib",
};

function normalizeProjectUrl(url: string | null | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed || trimmed === "n/a") return "";
  return trimmed
    .replace(/^git\+/, "")
    .replace(/^git:\/\/github\.com\//, "https://github.com/")
    .replace(/^github:/, "https://github.com/")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/\.git$/, "");
}

function getLicenseUrl(license: string): string {
  const normalized = license.trim();
  const direct = LICENSE_URLS[normalized.toLowerCase()];
  if (direct) return direct;

  // Compound expressions have no single license URL; link the first named
  // license, matching the frontend report generator's fallback.
  const firstId = normalized.match(/[A-Za-z0-9][A-Za-z0-9.+-]*/)?.[0];
  return firstId ? (LICENSE_URLS[firstId.toLowerCase()] ?? "") : "";
}

function toRustDependency(pkg: CargoPackage): RustDependency {
  const moduleName = pkg.name.trim();
  const moduleVersion = pkg.version.trim();
  const moduleLicense = pkg.license?.trim() || "Unknown";
  const moduleUrl =
    normalizeProjectUrl(pkg.repository) ||
    normalizeProjectUrl(pkg.homepage) ||
    `https://crates.io/crates/${moduleName}`;

  return {
    moduleName,
    moduleUrl,
    moduleVersion,
    moduleLicense,
    moduleLicenseUrl: getLicenseUrl(moduleLicense) || moduleUrl,
  };
}

export function buildRustLicenseReport(
  metadatas: CargoMetadata[],
): RustLicenseReport {
  const byCrate = new Map<string, RustDependency>();

  for (const metadata of metadatas) {
    for (const pkg of metadata.packages) {
      // Workspace/path packages have no source; only registry crates are
      // third-party dependencies.
      if (!pkg.source || !pkg.name || !pkg.version) continue;
      const dependency = toRustDependency(pkg);
      const key = `${dependency.moduleName}\u0000${dependency.moduleVersion}`;
      if (!byCrate.has(key)) {
        byCrate.set(key, dependency);
      }
    }
  }

  const dependencies = [...byCrate.values()].sort((a, b) => {
    if (a.moduleName !== b.moduleName) {
      return a.moduleName < b.moduleName ? -1 : 1;
    }
    if (a.moduleVersion !== b.moduleVersion) {
      return a.moduleVersion < b.moduleVersion ? -1 : 1;
    }
    return 0;
  });

  return { dependencies };
}

type ExpressionResult = { allowed: boolean };

function tokenizeLicenseExpression(expression: string): string[] {
  // Legacy Cargo manifests use "MIT/Apache-2.0" for dual licensing, which is
  // an SPDX OR expression.
  const normalized = expression.trim().replace(/\s*\/\s*/g, " OR ");
  return normalized.match(/\(|\)|[^\s()]+/g) ?? [];
}

export function isAllowedLicenseExpression(expression: string): boolean {
  const tokens = tokenizeLicenseExpression(expression);
  let position = 0;

  const peek = (): string | undefined => tokens[position];
  const isOperator = (token: string | undefined, operator: string): boolean =>
    token?.toUpperCase() === operator;

  const parsePrimary = (): ExpressionResult => {
    const token = tokens[position];
    if (!token) throw new Error("missing license");
    if (token === "(") {
      position += 1;
      const result = parseOr();
      if (tokens[position] !== ")") throw new Error("missing closing paren");
      position += 1;
      return result;
    }
    if (
      token === ")" ||
      isOperator(token, "AND") ||
      isOperator(token, "OR") ||
      isOperator(token, "WITH")
    ) {
      throw new Error("unexpected operator");
    }
    position += 1;
    return { allowed: ALLOWED_LICENSES.has(token.toLowerCase()) };
  };

  const parseWith = (): ExpressionResult => {
    let result = parsePrimary();
    if (isOperator(peek(), "WITH")) {
      position += 1;
      const exception = tokens[position];
      if (!exception || exception === "(" || exception === ")") {
        throw new Error("missing exception");
      }
      position += 1;
      result = {
        allowed:
          result.allowed && ALLOWED_EXCEPTIONS.has(exception.toLowerCase()),
      };
    }
    return result;
  };

  const parseAnd = (): ExpressionResult => {
    let result = parseWith();
    while (isOperator(peek(), "AND")) {
      position += 1;
      const right = parseWith();
      result = { allowed: result.allowed && right.allowed };
    }
    return result;
  };

  function parseOr(): ExpressionResult {
    let result = parseAnd();
    while (isOperator(peek(), "OR")) {
      position += 1;
      const right = parseAnd();
      result = { allowed: result.allowed || right.allowed };
    }
    return result;
  }

  try {
    if (tokens.length === 0) return false;
    const result = parseOr();
    return result.allowed && position === tokens.length;
  } catch {
    return false;
  }
}

export function findRustLicenseWarnings(
  report: RustLicenseReport,
): RustLicenseWarning[] {
  const byLicense = new Map<string, RustDependency[]>();

  for (const dependency of report.dependencies) {
    if (isAllowedLicenseExpression(dependency.moduleLicense)) continue;
    const group = byLicense.get(dependency.moduleLicense);
    if (group) {
      group.push(dependency);
    } else {
      byLicense.set(dependency.moduleLicense, [dependency]);
    }
  }

  return [...byLicense.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0;
      return a < b ? -1 : 1;
    })
    .map(([licenseType, dependencies]) => {
      const packageCount = dependencies.length;
      const names = dependencies
        .slice(0, 5)
        .map((dep) => `${dep.moduleName}@${dep.moduleVersion}`)
        .join(", ");
      const suffix = packageCount > 5 ? ` and ${packageCount - 5} more` : "";
      const noun = packageCount === 1 ? "crate" : "crates";
      return {
        message: `Rust license "${licenseType}" is not on the allowlist (${packageCount} ${noun}: ${names}${suffix})`,
        licenseType,
        reason: "License expression is not on the Cargo/Rust allowlist",
        packageCount,
        affectedDependencies: dependencies.map((dep) => ({
          name: dep.moduleName,
          version: dep.moduleVersion,
          url: dep.moduleUrl,
        })),
      };
    });
}

function readCargoMetadata(manifestPath: string): CargoMetadata {
  const output = execFileSync(
    "cargo",
    [
      "metadata",
      "--locked",
      "--format-version",
      "1",
      "--manifest-path",
      manifestPath,
    ],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const parsed: unknown = JSON.parse(output);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as { packages?: unknown }).packages)
  ) {
    throw new Error(`Invalid cargo metadata for ${manifestPath}`);
  }
  return parsed as CargoMetadata;
}

export function generateRustLicenseReport(): RustLicenseReport {
  const metadatas = CARGO_MANIFESTS.map((manifest) =>
    readCargoMetadata(path.join(REPO_ROOT, manifest)),
  );
  return buildRustLicenseReport(metadatas);
}

export function writeRustLicenseReport(report: RustLicenseReport): void {
  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`);

  const warnings = findRustLicenseWarnings(report);
  if (warnings.length > 0) {
    mkdirSync(path.dirname(WARNINGS_FILE), { recursive: true });
    const warningFile: RustLicenseWarningsFile = { warnings };
    writeFileSync(WARNINGS_FILE, `${JSON.stringify(warningFile, null, 2)}\n`);
    for (const warning of warnings) {
      console.warn(`⚠️  ${warning.message}`);
    }
  } else {
    rmSync(WARNINGS_FILE, { force: true });
  }

  console.log(
    `✅ Rust license report: ${report.dependencies.length} crates -> ${path.relative(REPO_ROOT, OUTPUT_FILE)}`,
  );
  if (warnings.length > 0) {
    console.warn(`⚠️  ${warnings.length} license warning group(s) found`);
  } else {
    console.log("✅ All Rust licenses are on the allowlist");
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return !!entry && import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isMainModule()) {
  try {
    writeRustLicenseReport(generateRustLicenseReport());
  } catch (error) {
    console.error(
      "❌ Failed to generate Rust license report:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }
}
