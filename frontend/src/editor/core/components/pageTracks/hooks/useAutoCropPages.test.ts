import { describe, expect, it } from "vitest";
import { dropChangesToEditedPages } from "@editor/components/pageTracks/hooks/useAutoCropPages";
import type {
  PageCrop,
  TrackPage,
  TrackWorkspace,
} from "@editor/components/pageTracks/types";
import type { FileId } from "@editor/types/file";

const FILE = "file-1" as FileId;
const AUTO: PageCrop = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
const BY_HAND: PageCrop = { x: 0.3, y: 0.3, width: 0.4, height: 0.4 };

function page(id: string, crop?: PageCrop): TrackPage {
  return { kind: "blank", id, rotation: 0, width: 612, height: 792, crop };
}

function workspace(pages: TrackPage[]): TrackWorkspace {
  return {
    order: [FILE],
    tracks: { [FILE]: { fileId: FILE, name: "a.pdf", isNew: false, pages } },
  };
}

describe("dropChangesToEditedPages", () => {
  const changes = [
    { pageId: "p1", crop: AUTO },
    { pageId: "p2", crop: AUTO },
  ];
  const before = new Map<string, PageCrop | undefined>([
    ["p1", undefined],
    ["p2", undefined],
  ]);

  it("keeps the auto crop of pages nobody touched", () => {
    const now = workspace([page("p1"), page("p2")]);
    expect(dropChangesToEditedPages(changes, before, now)).toEqual(changes);
  });

  it("leaves a crop made by hand during the run alone", () => {
    const now = workspace([page("p1", BY_HAND), page("p2")]);
    expect(dropChangesToEditedPages(changes, before, now)).toEqual([
      { pageId: "p2", crop: AUTO },
    ]);
  });

  it("skips pages deleted during the run", () => {
    const now = workspace([page("p2")]);
    expect(dropChangesToEditedPages(changes, before, now)).toEqual([
      { pageId: "p2", crop: AUTO },
    ]);
  });
});
