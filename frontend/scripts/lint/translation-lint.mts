#!/usr/bin/env node
/**
 * Translation checks: every locale parses as TOML with no dotted keys, every key
 * the source uses exists in the English locales, and every en-US key is used.
 * On CI each finding is also a GitHub annotation, so it shows on the line.
 */
import fs from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";
// oxlint-disable-next-line no-restricted-imports -- sibling lint module; no alias covers scripts/
import {
  I18N_PROJECTS,
  REPO_ROOT,
  findMissingKeys,
  findUnusedKeys,
  type TranslationProject,
} from "./translationAudit.mts";

const LOCALES_DIR = path.join(
  import.meta.dirname,
  "..",
  "..",
  "public",
  "locales",
);
const ON_CI = process.env.GITHUB_ACTIONS === "true";

interface Finding {
  file: string;
  line?: number;
  column?: number;
  message: string;
}

const findings: Finding[] = [
  ...checkLocaleFiles(),
  ...I18N_PROJECTS.flatMap(checkMissing),
  ...I18N_PROJECTS.flatMap(checkUnused),
];

for (const finding of findings) report(finding);
if (findings.length > 0) {
  process.stderr.write(
    `\n${findings.length} translation problem(s). Unused keys that are assembled at ` +
      "runtime go in the project's ignoredKeyPatterns in scripts/lint/translationAudit.mts.\n",
  );
  process.exit(1);
}

function checkLocaleFiles(): Finding[] {
  const locales = fs
    .readdirSync(LOCALES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (locales.length === 0) {
    return [{ file: relative(LOCALES_DIR), message: "No locale directories" }];
  }

  return locales.flatMap((locale): Finding[] => {
    const file = path.join(LOCALES_DIR, locale, "translation.toml");
    if (!fs.existsSync(file)) {
      return [{ file: relative(file), message: "Missing translation.toml" }];
    }
    const content = fs.readFileSync(file, "utf8");
    if (content.trim() === "") {
      return [{ file: relative(file), message: "Empty translation file" }];
    }
    let data: unknown;
    try {
      data = parse(content);
    } catch (error) {
      return [
        { file: relative(file), message: `Invalid TOML: ${messageOf(error)}` },
      ];
    }
    return findDottedKeys(data).map((key) => ({
      file: relative(file),
      message: `Dotted key ${key}: nest it as a table instead`,
    }));
  });
}

function checkMissing(project: TranslationProject): Finding[] {
  const { missing, usedCount } = findMissingKeys(project);
  const floor = project.minUsedKeys ?? 1;
  if (usedCount <= floor) {
    return [
      scanBroken(
        project,
        `found ${usedCount} used keys, expected more than ${floor}`,
      ),
    ];
  }
  return missing.map(({ key, fallback, file, line, column }) => ({
    file: relative(file),
    line,
    column,
    message: `Missing English translation for ${key} (${fallback})`,
  }));
}

function checkUnused(project: TranslationProject): Finding[] {
  const { unused, localeCount } = findUnusedKeys(project);
  const floor = project.minLocaleKeys ?? 1;
  if (localeCount <= floor) {
    return [
      scanBroken(
        project,
        `found ${localeCount} locale keys, expected more than ${floor}`,
      ),
    ];
  }
  return unused.map((key) => ({
    file: relative(project.localeFile),
    message: `Unused en-US translation: ${key}`,
  }));
}

// A scan that finds almost nothing means the scanner broke, not that the
// translations are clean, so it fails rather than passing silently.
function scanBroken(project: TranslationProject, detail: string): Finding {
  return {
    file: relative(project.localeFile),
    message: `Translation scan for ${project.name} looks broken: ${detail}`,
  };
}

function findDottedKeys(node: unknown, segments: string[] = []): string[] {
  if (!node || typeof node !== "object") return [];
  return Object.entries(node as Record<string, unknown>).flatMap(
    ([key, value]) => [
      ...(key.includes(".") ? [[...segments, key].join(".")] : []),
      ...findDottedKeys(value, [...segments, key]),
    ],
  );
}

function report({ file, line, column, message }: Finding): void {
  const location = [file, line, column]
    .filter((part) => part !== undefined)
    .join(":");
  process.stderr.write(`${location}: ${message}\n`);
  if (ON_CI) {
    const position =
      line === undefined ? "" : `,line=${line},col=${column ?? 1}`;
    process.stdout.write(`::error file=${file}${position}::${message}\n`);
  }
}

function relative(file: string): string {
  return path.relative(REPO_ROOT, file).replace(/\\/g, "/");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
