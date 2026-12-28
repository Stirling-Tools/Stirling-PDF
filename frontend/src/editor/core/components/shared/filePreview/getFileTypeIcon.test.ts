import { describe, expect, it } from "vitest";
import { getFileDocVariant } from "@editor/components/shared/filePreview/getFileTypeIcon";

describe("getFileDocVariant", () => {
  it.each([
    [
      "pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "doc",
    ],
    ["epub", "application/epub+zip", "doc"],
    ["fb2", "application/xml", "doc"],
    ["zip", "application/zip", "archive"],
    ["xml", "application/xml", "code"],
  ])(
    "draws %s by its extension, not a word in its MIME type",
    (ext, mime, variant) => {
      expect(getFileDocVariant(ext, mime)).toBe(variant);
    },
  );
});
