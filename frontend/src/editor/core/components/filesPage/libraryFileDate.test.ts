import { describe, expect, it } from "vitest";
import { libraryFileDate } from "@editor/components/filesPage/libraryFileDate";

describe("libraryFileDate", () => {
  it("ranks Recents by the later of added and last opened", () => {
    expect(
      libraryFileDate(
        { createdAt: 100, lastOpenedAt: 500, lastModified: 1 },
        "recent",
      ),
    ).toBe(500);
    expect(libraryFileDate({ createdAt: 100, lastModified: 1 }, "recent")).toBe(
      100,
    );
  });

  it("uses last modified outside Recents", () => {
    expect(
      libraryFileDate({ createdAt: 100, lastOpenedAt: 500, lastModified: 7 }),
    ).toBe(7);
  });
});
