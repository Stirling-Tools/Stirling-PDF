import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  RIGHTS_MANAGED_COPY_ENDPOINTS,
  RIGHTS_MANAGED_UNSUPPORTED_ENDPOINTS,
} from "@editor/services/rightsManagedTools";
import { SESSION_OPERATIONS } from "@editor/services/pdfSessionUnlock";
import { EXTENDED_SESSION_OPERATIONS } from "@editor/services/rightsManagedSession";
import { PdfPermissionFlag } from "@embedpdf/models";

const REPO_ROOT = path.resolve(__dirname, "../../../../..");
const javaSource = (file: string) =>
  fs.readFileSync(path.join(REPO_ROOT, file), "utf8");

const PROTECTED_RUNS = javaSource(
  "app/proprietary/src/main/java/stirling/software/proprietary/policy/engine/ProtectedPdfRuns.java",
);
const SESSION_PERMISSIONS = javaSource(
  "app/core/src/main/java/stirling/software/SPDF/service/PdfSessionPermissions.java",
);

function endpointsIn(text: string): string[] {
  return [...text.matchAll(/"(\/api\/v1\/[^"]+)"/g)].map((m) => m[1]);
}

function javaSet(source: string, name: string): string[] {
  const match = source.match(
    new RegExp(`${name}\\s*=\\s*Set\\.of\\(([^;]*)\\);`),
  );
  expect(match, `${name} not found`).not.toBeNull();
  return endpointsIn(match![1]).sort();
}

const JAVA_PERMISSIONS: [RegExp, PdfPermissionFlag][] = [
  [/\bassemble\b/, PdfPermissionFlag.AssembleDocument],
  [/canExtractContent\(\)/, PdfPermissionFlag.CopyContents],
  [/canModifyAnnotations\(\)/, PdfPermissionFlag.ModifyAnnotations],
  [/canModify\(\)/, PdfPermissionFlag.ModifyContents],
];

function javaSessionOperations(
  start: string,
  end: string,
): Map<string, PdfPermissionFlag[]> {
  const from = SESSION_PERMISSIONS.indexOf(start);
  const to = SESSION_PERMISSIONS.indexOf(end, from);
  expect(from, `${start} not found`).toBeGreaterThan(-1);
  expect(to, `${end} not found`).toBeGreaterThan(from);
  const body = SESSION_PERMISSIONS.slice(from, to);
  const operations = new Map<string, PdfPermissionFlag[]>();
  for (const [, endpoints, rule] of body.matchAll(
    /case\s+((?:"[^"]+",?\s*)+)->([^;]*);/g,
  )) {
    const flags = JAVA_PERMISSIONS.filter(([pattern]) => pattern.test(rule))
      .map(([, flag]) => flag)
      .sort();
    for (const endpoint of endpointsIn(endpoints))
      operations.set(endpoint, flags);
  }
  return operations;
}

describe("Purview and protected-session endpoint lists (frontend ↔ backend)", () => {
  it("refuses the same tools for Purview files", () => {
    expect([...RIGHTS_MANAGED_UNSUPPORTED_ENDPOINTS].sort()).toEqual(
      javaSet(PROTECTED_RUNS, "PURVIEW_UNSUPPORTED"),
    );
  });

  it("needs the copy right for the same tools", () => {
    expect([...RIGHTS_MANAGED_COPY_ENDPOINTS].sort()).toEqual(
      javaSet(PROTECTED_RUNS, "PURVIEW_NEEDS_COPY"),
    );
  });

  it.each([
    {
      name: "password-protected PDFs",
      operations: SESSION_OPERATIONS,
      start: "boolean permitted =",
      end: "default -> {",
    },
    {
      name: "attachment tools with Purview on",
      operations: EXTENDED_SESSION_OPERATIONS,
      start: "boolean attachmentOperationPermitted(",
      end: "default -> throw",
    },
  ])(
    "asks for the same PDF permissions for $name",
    ({ operations, start, end }) => {
      const frontend = new Map(
        [...operations].map(([endpoint, flags]) => [
          endpoint,
          [...flags].sort(),
        ]),
      );
      expect(frontend).toEqual(javaSessionOperations(start, end));
    },
  );
});
