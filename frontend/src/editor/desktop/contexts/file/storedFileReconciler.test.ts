// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { StirlingFileStub } from "@editor/types/fileContext";
import type { FileId } from "@editor/types/file";

// The three hooks that carry a record's link to its disk original around the
// app. They have no other home now, so a change here is a silent one.

const getDiskFileState = vi.hoisted(() => vi.fn());
const readFileFromDisk = vi.hoisted(() => vi.fn());
const isRecordReadable = vi.hoisted(() => vi.fn());
const updateFileMetadata = vi.hoisted(() => vi.fn());
vi.mock("@editor/services/desktopFileLink", () => ({
  desktopFileLinkingSupported: true,
  getDiskFileState,
  readFileFromDisk,
}));
vi.mock("@editor/services/fileStorage", () => ({
  fileStorage: {
    getStirlingFile: vi.fn(),
    deleteStirlingFile: vi.fn(),
    updateFileMetadata,
    isRecordReadable,
  },
}));
vi.mock("@editor/components/toast", () => ({ alert: vi.fn() }));

import { pendingFilePathMappings } from "@editor/services/pendingFilePathMappings";
import {
  persistedSourceFields,
  inheritedSourceLink,
  sourceLinkForNewFile,
  reconcileBeforeOpen,
  type ReconcilePort,
} from "@editor/contexts/file/storedFileReconciler";

const PATH = "C:/docs/report.pdf";
let file: File;

const stub = (over: Partial<StirlingFileStub> = {}): StirlingFileStub =>
  ({
    id: "f1" as FileId,
    name: "report.pdf",
    type: "application/pdf",
    size: 100,
    lastModified: 5000,
    isLeaf: true,
    versionNumber: 1,
    ...over,
  }) as StirlingFileStub;

beforeEach(() => {
  vi.clearAllMocks();
  file = new File(["pdf"], "report.pdf", { lastModified: 5000 });
  getDiskFileState.mockResolvedValue({
    availability: "present",
    size: 100,
    modifiedMs: 5000,
  });
  readFileFromDisk.mockResolvedValue(null);
  isRecordReadable.mockResolvedValue(true);
  updateFileMetadata.mockResolvedValue(true);
});

describe("persistedSourceFields", () => {
  it("ignores an update that only touches content", () => {
    expect(persistedSourceFields({ size: 12, thumbnailUrl: "blob:x" })).toBe(
      null,
    );
  });

  it("picks out the link fields and leaves the rest behind", () => {
    expect(
      persistedSourceFields({
        localFilePath: PATH,
        diskSyncedSize: 100,
        thumbnailUrl: "blob:x",
      }),
    ).toEqual({ localFilePath: PATH, diskSyncedSize: 100 });
  });

  it("carries a cleared field through, since a detach is written as undefined", () => {
    const fields = persistedSourceFields({ localFilePath: undefined });
    expect(fields).not.toBe(null);
    expect(fields).toHaveProperty("localFilePath", undefined);
  });
});

describe("inheritedSourceLink", () => {
  it("passes the path and its baseline to the derived file", () => {
    expect(
      inheritedSourceLink(
        stub({
          localFilePath: PATH,
          diskSyncedSize: 100,
          diskSyncedModifiedMs: 5000,
        }),
      ),
    ).toEqual({
      localFilePath: PATH,
      diskSyncedSize: 100,
      diskSyncedModifiedMs: 5000,
    });
  });

  it("gives an unlinked source nothing to pass on", () => {
    expect(inheritedSourceLink(stub())).toEqual({});
  });
});

describe("sourceLinkForNewFile", () => {
  it("links a file the open dialog registered, and baselines it", async () => {
    pendingFilePathMappings.set(file, PATH);
    await expect(sourceLinkForNewFile(file)).resolves.toEqual({
      localFilePath: PATH,
      diskSyncedSize: 100,
      diskSyncedModifiedMs: 5000,
    });
    const copy = new File(["pdf"], "report.pdf", { lastModified: 5000 });
    await expect(sourceLinkForNewFile(copy)).resolves.toEqual({});
  });

  it("links without a baseline when disk cannot be read right now", async () => {
    pendingFilePathMappings.set(file, PATH);
    getDiskFileState.mockResolvedValue({
      availability: "unavailable",
      reason: "permission",
    });
    await expect(sourceLinkForNewFile(file)).resolves.toEqual({
      localFilePath: PATH,
    });
  });

  it("leaves a file that came from nowhere unlinked", async () => {
    await expect(sourceLinkForNewFile(file)).resolves.toEqual({});
    expect(getDiskFileState).not.toHaveBeenCalled();
  });
});

describe("reconcileBeforeOpen — a stored copy whose bytes are lost", () => {
  const port = {} as ReconcilePort;
  // In step with disk: the open would otherwise serve the stored copy untouched.
  const linked = (over: Partial<StirlingFileStub> = {}) =>
    stub({
      localFilePath: PATH,
      diskSyncedSize: 100,
      diskSyncedModifiedMs: 5000,
      ...over,
    });

  beforeEach(() => {
    readFileFromDisk.mockResolvedValue(new Uint8Array(100).buffer);
  });

  it("serves the stored copy while it is readable", async () => {
    const decision = await reconcileBeforeOpen(linked(), port);
    expect(decision.file).toBeUndefined();
    expect(readFileFromDisk).not.toHaveBeenCalled();
  });

  it("opens the original from disk, and repairs the stored copy from it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    isRecordReadable.mockResolvedValue(false);

    const decision = await reconcileBeforeOpen(linked(), port);

    expect(decision.file?.size).toBe(100);
    expect(decision.contentReplaced).toBe(true);
    expect(updateFileMetadata).toHaveBeenCalledWith(
      "f1",
      expect.objectContaining({ data: decision.file }),
    );
  });

  it("never serves disk for a version the original no longer matches", async () => {
    isRecordReadable.mockResolvedValue(false);
    for (const over of [{ isLeaf: false }, { isDirty: true }]) {
      const decision = await reconcileBeforeOpen(linked(over), port);
      expect(decision.file).toBeUndefined();
    }
    expect(readFileFromDisk).not.toHaveBeenCalled();
  });
});
