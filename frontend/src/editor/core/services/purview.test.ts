import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import apiClient from "@editor/services/apiClient";
import {
  enablePurview,
  loadPurview,
  purview,
  purviewRevision,
  resetPurview,
} from "@editor/services/purview";
import {
  preflightPdfOperation,
  prepareReadOnlyInput,
  prepareUnlockedFile,
  protectUnlockedResults,
  supportsSessionUnlock,
} from "@editor/services/pdfSessionUnlock";
import { rememberUnencryptedPdf } from "@editor/services/pdfAccessService";
import { createStirlingFile } from "@editor/types/fileContext";

const chunk = vi.hoisted(() => ({ loads: 0 }));
vi.mock("@editor/services/apiClient", () => ({
  default: { post: vi.fn(), get: vi.fn() },
}));
vi.mock("@editor/services/purviewModule", () => {
  chunk.loads++;
  return { loadedForTest: true };
});

const ROTATE = "/api/v1/general/rotate-pdf";
const SRC = path.resolve(__dirname, "../..");
const LAZY = [
  "services/purviewModule",
  "services/rightsManagedPdf",
  "services/rightsManagedTools",
  "services/rightsManagedSession",
  "services/purviewVersionGuard",
  "hooks/tools/getPdfInfo/rightsManagedInfo",
  "components/viewer/RightsManagedPdfPanel",
  "components/viewer/RightsManagedPdfBanner",
  "components/viewer/protection/UnifiedPdfProtectionStatus",
  "components/viewer/protection/ProtectionIndicator",
];

/** A PDF carrying the Purview marker, whose bytes nothing may read. */
function unreadablePdf() {
  const file = createStirlingFile(
    new File(["%PDF-1.7 /MicrosoftIRMServices"], "a.pdf", {
      type: "application/pdf",
    }),
  );
  const reads = [
    vi.spyOn(file, "arrayBuffer"),
    vi.spyOn(file, "slice"),
    vi.spyOn(file, "stream"),
    vi.spyOn(file, "text"),
  ];
  return { file, readCount: () => reads.flatMap((r) => r.mock.calls).length };
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "tests" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec|stories)\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });
}

afterEach(resetPurview);

describe("a server without Purview protection", () => {
  it("runs a tool without reading, asking about or changing an ordinary file", async () => {
    const { file, readCount } = unreadablePdf();
    rememberUnencryptedPdf(file, 1);
    const revision = purviewRevision();
    const output = new File(["%PDF-1.7 out"], "out.pdf");

    await expect(
      preflightPdfOperation([file], ROTATE, true, async () => false),
    ).resolves.toBe(true);
    await expect(prepareUnlockedFile(file, ROTATE)).resolves.toBe(file);
    await expect(prepareReadOnlyInput(file, ROTATE)).resolves.toEqual({
      file,
      rightsManaged: null,
    });
    const outputs = [output];
    await expect(protectUnlockedResults(outputs, [file], ROTATE)).resolves.toBe(
      outputs,
    );

    expect(readCount()).toBe(0);
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(purviewRevision()).toBe(revision);
    expect(await loadPurview()).toBeNull();
    expect(purview()).toBeNull();
    expect(chunk.loads).toBe(0);
  });

  it("keeps protected attachment tools off without limiting the other tools", () => {
    const attachmentTools = [
      "/api/v1/misc/list-attachments",
      "/api/v1/misc/extract-attachments",
      "/api/v1/misc/extract-single-attachment",
      "/api/v1/misc/add-attachments",
      "/api/v1/misc/batch-process-attachments",
    ];
    expect(attachmentTools.filter(supportsSessionUnlock)).toEqual([]);
    const supported = [
      ROTATE,
      "/api/v1/security/add-watermark",
      "/api/v1/misc/ocr-pdf",
      "/api/v1/security/auto-redact",
    ];
    expect(supported.filter(supportsSessionUnlock)).toEqual(supported);
  });

  it("never pulls Purview code into the app's own chunks", () => {
    const offenders = sourceFiles(SRC).flatMap((file) => {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      if (LAZY.some((name) => relative.includes(`/${name}.`))) return [];
      const source = fs.readFileSync(file, "utf8");
      return LAZY.map((name) => ` from "@editor/${name}"`)
        .filter((clause) => source.includes(clause))
        .filter((clause) => {
          const before = `\n${source.slice(0, source.indexOf(clause))}`;
          const start = Math.max(
            before.lastIndexOf("\nimport "),
            before.lastIndexOf("\nexport "),
          );
          return !/^\n(?:import|export) type\b/.test(before.slice(start));
        })
        .map((clause) => `${relative}${clause}`);
    });
    expect(offenders).toEqual([]);
  }, 60_000);
});

describe("a server with Purview protection", () => {
  it("fetches the code once and tells the interface", async () => {
    const revision = purviewRevision();
    enablePurview();
    const [first, second] = await Promise.all([loadPurview(), loadPurview()]);

    expect(first).toBe(second);
    expect(purview()).toBe(first);
    expect(chunk.loads).toBe(1);
    expect(purviewRevision()).toBeGreaterThan(revision);
  });
});
