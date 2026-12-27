import { describe, expect, test } from "vitest";
import {
  getDocumentFileDialogFilter,
  supportedFormatsToDialogFilter,
} from "@editor/utils/fileDialogUtils";

describe("supportedFormatsToDialogFilter", () => {
  test("builds a native dialog filter from tool formats, including svg", () => {
    expect(supportedFormatsToDialogFilter(["pdf", "svg", ".docx"])).toEqual([
      {
        name: "Documents",
        extensions: ["pdf", "PDF", "svg", "SVG", "docx", "DOCX", "zip"],
      },
      { name: "All files", extensions: ["*"] },
    ]);
  });

  test("keeps zip visible for extraction when formats are pdf-only", () => {
    expect(supportedFormatsToDialogFilter(["pdf"])).toEqual([
      { name: "Documents", extensions: ["pdf", "PDF", "zip"] },
      { name: "All files", extensions: ["*"] },
    ]);
  });

  test("returns undefined for no formats so callers keep the default filter", () => {
    expect(supportedFormatsToDialogFilter([])).toBeUndefined();
    expect(supportedFormatsToDialogFilter(["."])).toBeUndefined();
  });
});

describe("getDocumentFileDialogFilter", () => {
  test("allows selecting svg files from the default desktop picker", () => {
    expect(getDocumentFileDialogFilter()[0]?.extensions).toContain("svg");
  });
});
