import { afterEach, describe, expect, it } from "vitest";
import type { FileId } from "@editor/types/file";
import { reviewMode } from "@editor/tools/pdfTextEditor/store/reviewMode";
import { reviewLanguage } from "@editor/tools/pdfTextEditor/store/reviewLanguage";
import { reviewDocumentTitle } from "@editor/tools/pdfTextEditor/store/reviewDocumentTitle";
import { reviewFontEmbedding } from "@editor/tools/pdfTextEditor/store/reviewFontEmbedding";

const FILE = "file-1" as FileId;

describe("reviewMode.close", () => {
  afterEach(() => {
    reviewMode.close();
    reviewLanguage.set({ open: null, requested: null });
    reviewDocumentTitle.set({ open: null, requested: null });
    reviewFontEmbedding.set({ open: null, requested: null });
  });

  it("drops a language the report picked for a file the review never opened", () => {
    reviewMode.set({ reviewing: true });
    reviewLanguage.set({ requested: { fileId: FILE, language: "fr-FR" } });
    reviewMode.close();
    expect(reviewMode.get().reviewing).toBe(false);
    expect(reviewLanguage.get().requested).toBeNull();
  });

  it("drops every fix the report asked for a file the review never opened", () => {
    reviewMode.set({
      reviewing: true,
      startAt: { fileId: FILE, pageIndex: 0, target: "untagged" },
    });
    reviewDocumentTitle.set({ requested: { fileId: FILE, title: "Report" } });
    reviewFontEmbedding.set({ requested: FILE });
    reviewMode.close();
    expect(reviewMode.get().startAt).toBeNull();
    expect(reviewDocumentTitle.get().requested).toBeNull();
    expect(reviewFontEmbedding.get().requested).toBeNull();
  });
});
