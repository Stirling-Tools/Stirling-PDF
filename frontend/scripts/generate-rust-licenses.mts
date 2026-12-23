// Generates the third-party license report for the desktop Rust build from the
// three committed Cargo graphs. Output feeds the desktop-only licenses card so
// Cargo dependency changes are tracked alongside the Gradle and npm reports.
//
// Run: `node scripts/generate-rust-licenses.mts`
//      or `task desktop:licenses:generate` from the repo root.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const DEFAULT_POLICY_FILE = path.join(
  DEFAULT_REPO_ROOT,
  "frontend",
  "src-tauri",
  "rust-allowed-licenses.json",
);

export const CARGO_MANIFESTS = [
  "frontend/src-tauri/Cargo.toml",
  "frontend/src-tauri/provisioner/Cargo.toml",
  "frontend/src-tauri/thumbnail-handler/Cargo.toml",
] as const;

export interface RustLicensePolicy {
  allowedLicenses: string[];
  allowedExceptions?: string[];
}

interface CompiledRustLicensePolicy {
  allowedLicenses: Set<string>;
  allowedExceptions: Set<string>;
}

export function loadRustLicensePolicy(filePath: string): RustLicensePolicy {
  const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`Invalid Rust license policy: ${filePath}`);
  }
  const { allowedLicenses, allowedExceptions } = parsed as {
    allowedLicenses?: unknown;
    allowedExceptions?: unknown;
  };
  if (
    !Array.isArray(allowedLicenses) ||
    !allowedLicenses.every((license) => typeof license === "string")
  ) {
    throw new Error(
      `Invalid allowedLicenses in Rust license policy: ${filePath}`,
    );
  }
  if (
    allowedExceptions !== undefined &&
    (!Array.isArray(allowedExceptions) ||
      !allowedExceptions.every((exception) => typeof exception === "string"))
  ) {
    throw new Error(
      `Invalid allowedExceptions in Rust license policy: ${filePath}`,
    );
  }
  return {
    allowedLicenses,
    allowedExceptions: allowedExceptions ?? [],
  };
}

const DEFAULT_POLICY = loadRustLicensePolicy(DEFAULT_POLICY_FILE);

function compilePolicy(
  policy: RustLicensePolicy = DEFAULT_POLICY,
): CompiledRustLicensePolicy {
  return {
    allowedLicenses: new Set(
      policy.allowedLicenses.map((license) => license.toLowerCase()),
    ),
    allowedExceptions: new Set(
      (policy.allowedExceptions ?? []).map((exception) =>
        exception.toLowerCase(),
      ),
    ),
  };
}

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
  const byCrate = new Map<
    string,
    { dependency: RustDependency; source: string }
  >();

  for (const metadata of metadatas) {
    for (const pkg of metadata.packages) {
      // Workspace/path packages have no source; only registry crates are
      // third-party dependencies.
      if (!pkg.source || !pkg.name || !pkg.version) continue;
      const dependency = toRustDependency(pkg);
      const source = pkg.source;
      const key = `${dependency.moduleName}\u0000${dependency.moduleVersion}\u0000${source}`;
      if (!byCrate.has(key)) {
        byCrate.set(key, { dependency, source });
      }
    }
  }

  const dependencies = [...byCrate.values()]
    .sort((a, b) => {
      const left = [
        a.dependency.moduleName,
        a.dependency.moduleVersion,
        a.source,
        a.dependency.moduleLicense,
        a.dependency.moduleUrl,
      ];
      const right = [
        b.dependency.moduleName,
        b.dependency.moduleVersion,
        b.source,
        b.dependency.moduleLicense,
        b.dependency.moduleUrl,
      ];
      for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) {
          return left[index] < right[index] ? -1 : 1;
        }
      }
      return 0;
    })
    .map(({ dependency }) => dependency);

  return { dependencies };
}

type ExpressionResult = { allowed: boolean };

function tokenizeLicenseExpression(expression: string): string[] {
  // Legacy Cargo manifests use "MIT/Apache-2.0" for dual licensing, which is
  // an SPDX OR expression.
  const normalized = expression.trim().replace(/\s*\/\s*/g, " OR ");
  return normalized.match(/\(|\)|[^\s()]+/g) ?? [];
}

function isAllowedLicenseExpressionWithPolicy(
  expression: string,
  policy: CompiledRustLicensePolicy,
): boolean {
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
    return { allowed: policy.allowedLicenses.has(token.toLowerCase()) };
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
          result.allowed &&
          policy.allowedExceptions.has(exception.toLowerCase()),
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

export function isAllowedLicenseExpression(
  expression: string,
  policy: RustLicensePolicy = DEFAULT_POLICY,
): boolean {
  return isAllowedLicenseExpressionWithPolicy(
    expression,
    compilePolicy(policy),
  );
}

export function findRustLicenseWarnings(
  report: RustLicenseReport,
  policy: RustLicensePolicy = DEFAULT_POLICY,
): RustLicenseWarning[] {
  const compiledPolicy = compilePolicy(policy);
  const byLicense = new Map<string, RustDependency[]>();

  for (const dependency of report.dependencies) {
    if (
      isAllowedLicenseExpressionWithPolicy(
        dependency.moduleLicense,
        compiledPolicy,
      )
    )
      continue;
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

function readCargoMetadata(
  manifestPath: string,
  repoRoot: string,
): CargoMetadata {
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
      cwd: repoRoot,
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

export function generateRustLicenseReport(
  repoRoot: string = DEFAULT_REPO_ROOT,
): RustLicenseReport {
  const metadatas = CARGO_MANIFESTS.map((manifest) =>
    readCargoMetadata(path.join(repoRoot, manifest), repoRoot),
  );
  return buildRustLicenseReport(metadatas);
}

export interface RustLicenseWriteOptions {
  repoRoot?: string;
  outputFile?: string;
  warningsFile?: string;
}

export function writeRustLicenseReport(
  report: RustLicenseReport,
  policy: RustLicensePolicy = DEFAULT_POLICY,
  options: RustLicenseWriteOptions = {},
): void {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const outputFile = options.outputFile
    ? path.resolve(repoRoot, options.outputFile)
    : path.join(
        repoRoot,
        "frontend",
        "src",
        "assets",
        "3rdPartyRustLicenses.json",
      );
  const warningsFile = options.warningsFile
    ? path.resolve(repoRoot, options.warningsFile)
    : path.join(repoRoot, "build", "reports", "rust-license-warnings.json");

  mkdirSync(path.dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, `${JSON.stringify(report, null, 2)}\n`);

  const warnings = findRustLicenseWarnings(report, policy);
  if (warnings.length > 0) {
    mkdirSync(path.dirname(warningsFile), { recursive: true });
    const warningFile: RustLicenseWarningsFile = { warnings };
    writeFileSync(warningsFile, `${JSON.stringify(warningFile, null, 2)}\n`);
    for (const warning of warnings) {
      console.warn(`⚠️  ${warning.message}`);
    }
  } else {
    rmSync(warningsFile, { force: true });
  }

  console.log(
    `✅ Rust license report: ${report.dependencies.length} crates -> ${path.relative(repoRoot, outputFile)}`,
  );
  if (warnings.length > 0) {
    console.warn(`⚠️  ${warnings.length} license warning group(s) found`);
  } else {
    console.log("✅ All Rust licenses are on the allowlist");
  }
}

function parseCliArgs(argv: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (!argument?.startsWith("--") || value === undefined) {
      throw new Error(`Expected --name value pairs, got: ${argument ?? ""}`);
    }
    values.set(argument.slice(2), value);
  }
  return values;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return !!entry && import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isMainModule()) {
  try {
    const cli = parseCliArgs(process.argv.slice(2));
    const repoRoot = path.resolve(
      cli.get("repo-root") ??
        process.env.RUST_LICENSE_REPO_ROOT ??
        DEFAULT_REPO_ROOT,
    );
    const allowlistPath = path.resolve(
      repoRoot,
      cli.get("allowlist") ??
        process.env.RUST_LICENSE_ALLOWLIST ??
        path.join("frontend", "src-tauri", "rust-allowed-licenses.json"),
    );
    writeRustLicenseReport(
      generateRustLicenseReport(repoRoot),
      loadRustLicensePolicy(allowlistPath),
      {
        repoRoot,
        outputFile: cli.get("output") ?? process.env.RUST_LICENSE_OUTPUT,
        warningsFile:
          cli.get("warnings") ?? process.env.RUST_LICENSE_WARNINGS_FILE,
      },
    );
  } catch (error) {
    console.error(
      "❌ Failed to generate Rust license report:",
      error instanceof Error ? error.message : error,
    );
    process.exit(1);
  }
}
