import { describe, expect, it } from "vitest";
import { sharpestFinishedRender } from "@editor/components/pageTracks/hooks/useTrackThumbnails";

describe("sharpestFinishedRender", () => {
  it("picks the page's highest finished scale", () => {
    const finished = new Map([
      ["a@1.5", "a-small"],
      ["a@3", "a-large"],
      ["b@3", "b-large"],
    ]);
    expect(sharpestFinishedRender(finished, "a")).toEqual({
      scale: 3,
      src: "a-large",
    });
  });

  it("falls back to the next scale once the sharpest is evicted", () => {
    const finished = new Map([
      ["a@1.5", "a-small"],
      ["a@3", "a-large"],
    ]);
    finished.delete("a@3");
    expect(sharpestFinishedRender(finished, "a")).toEqual({
      scale: 1.5,
      src: "a-small",
    });
  });

  it("does not match a page whose key starts with this one's", () => {
    expect(
      sharpestFinishedRender(new Map([["a:10@2", "other"]]), "a:1"),
    ).toBeNull();
  });
});
