import { describe, expect, it, vi } from "vitest";

const analysis = vi.hoisted(() => ({
  autoCropPageCrops: vi.fn(),
  getPdfAccess: vi.fn(),
  purview: vi.fn(),
}));
vi.mock("@editor/services/autoCropService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/autoCropService")
  >()),
  autoCropPageCrops: analysis.autoCropPageCrops,
}));
vi.mock("@editor/services/purview", () => ({ purview: analysis.purview }));
vi.mock("@editor/services/pdfAccessService", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@editor/services/pdfAccessService")
  >()),
  getPdfAccess: analysis.getPdfAccess,
}));

import {
  autoCropFilePages,
  autoCropTargets,
  dropChangesToEditedPages,
} from "@editor/components/pageTracks/hooks/useAutoCropPages";
import { DEFAULT_AUTO_CROP_OPTIONS } from "@editor/services/autoCropService";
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

describe("autoCropTargets", () => {
  function source(id: string, crop?: PageCrop): TrackPage {
    return {
      kind: "source",
      id,
      rotation: 0,
      width: 612,
      height: 792,
      crop,
      sourceFileId: FILE,
      sourcePageNumber: 1,
      sourceContentKey: "k",
    };
  }
  const pages = workspace([source("p1", BY_HAND), source("p2"), page("p3")]);
  const none = new Set<string>();

  it("leaves pages that are already cropped alone by default", () => {
    const { targets, alreadyCropped } = autoCropTargets(
      pages,
      none,
      DEFAULT_AUTO_CROP_OPTIONS,
    );
    expect(targets.map((target) => target.id)).toEqual(["p2"]);
    expect(alreadyCropped).toBe(1);
  });

  it("takes them too when overwriting", () => {
    const { targets, alreadyCropped } = autoCropTargets(pages, none, {
      ...DEFAULT_AUTO_CROP_OPTIONS,
      overwrite: true,
    });
    expect(targets.map((target) => target.id)).toEqual(["p1", "p2"]);
    expect(alreadyCropped).toBe(0);
  });

  it("counts only the selection when cropping selected pages", () => {
    const { targets, alreadyCropped } = autoCropTargets(
      pages,
      new Set(["p1"]),
      { ...DEFAULT_AUTO_CROP_OPTIONS, pages: "selected" },
    );
    expect(targets).toEqual([]);
    expect(alreadyCropped).toBe(1);
  });
});

describe("autoCropFilePages", () => {
  it("opens a password-protected PDF with the password it was unlocked with", async () => {
    analysis.getPdfAccess.mockReturnValue({ password: "secret" });
    analysis.autoCropPageCrops.mockResolvedValue(new Map([[1, AUTO]]));
    const file = new File(["%PDF-1.7"], "locked.pdf", {
      type: "application/pdf",
    });
    const second: TrackPage = {
      kind: "source",
      id: "p2",
      rotation: 0,
      width: 612,
      height: 792,
      sourceFileId: FILE,
      sourcePageNumber: 2,
      sourceContentKey: "k",
    };

    const changes = await autoCropFilePages(
      file,
      [second],
      DEFAULT_AUTO_CROP_OPTIONS,
    );

    expect(analysis.autoCropPageCrops).toHaveBeenCalledWith(
      expect.any(Blob),
      DEFAULT_AUTO_CROP_OPTIONS,
      [1],
      undefined,
      "secret",
    );
    expect(changes).toEqual([{ pageId: "p2", crop: AUTO }]);
  });

  it("reads the opened copy of a Purview-protected PDF, not its encrypted bytes", async () => {
    const stored = new File(["encrypted"], "labelled.pdf", {
      type: "application/pdf",
    });
    const opened = new File(["%PDF-1.7"], "labelled.pdf", {
      type: "application/pdf",
    });
    analysis.getPdfAccess.mockReturnValue(undefined);
    analysis.purview.mockReturnValue({ workingCopyOf: () => opened });
    analysis.autoCropPageCrops.mockResolvedValue(new Map());

    await autoCropFilePages(stored, [], DEFAULT_AUTO_CROP_OPTIONS);

    expect(analysis.autoCropPageCrops.mock.lastCall?.[0]).toBe(opened);
  });
});
