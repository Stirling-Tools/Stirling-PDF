import { describe, it, expect, vi, beforeEach } from "vitest";
import { expectConsole } from "@editor/tests/failOnConsole";
import type { StirlingFileStub } from "@editor/types/fileContext";
import type { FileId } from "@editor/types/file";

const disk = vi.hoisted(() => ({
  supported: true,
  present: new Set<string>(),
  unreachable: new Set<string>(),
}));

vi.mock("@editor/services/desktopFileLink", () => ({
  get desktopFileLinkingSupported() {
    return disk.supported;
  },
  getDiskFileState: vi.fn(async (path: string) =>
    disk.present.has(path)
      ? { availability: "present" as const, size: 0, modifiedMs: 0 }
      : disk.unreachable.has(path)
        ? { availability: "unavailable" as const, reason: "offline" as const }
        : { availability: "gone" as const },
  ),
  readFileFromDisk: vi.fn(async () => null),
}));

const deleteMultipleStirlingFiles = vi.hoisted(() => vi.fn(async () => 0));
const updateFileMetadata = vi.hoisted(() => vi.fn(async () => true));
const orphanedAncestorIds = vi.hoisted(() =>
  vi.fn(async (): Promise<FileId[]> => []),
);
const stored = vi.hoisted(() => new Map<string, StirlingFileStub>());

vi.mock("@editor/services/fileStorage", () => ({
  fileStorage: {
    deleteMultipleStirlingFiles,
    updateFileMetadata,
    orphanedAncestorIds,
    getStirlingFileStub: vi.fn(async (id: string) => stored.get(id) ?? null),
  },
}));

vi.mock("@editor/services/diskFileSync", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  GONE_RECHECK_MS: 0,
}));

const setting = vi.hoisted(() => ({
  removeMissing: false,
  otherWindows: false,
}));

vi.mock("@editor/services/missingRecentFilesSetting", () => ({
  shouldRemoveMissingRecentFiles: vi.fn(async () => setting.removeMissing),
  otherEditorWindowsOpen: vi.fn(async () => setting.otherWindows),
}));

import {
  pruneMissingRecentFiles,
  hasLocalRecord,
  type PruneOptions,
} from "@editor/services/pruneMissingRecentFiles";
import { getDiskFileState } from "@editor/services/desktopFileLink";
import { beginSelfWrite, endSelfWrite } from "@editor/services/diskFileSync";

/** Prune with the given stubs as what storage holds. */
function prune(stubs: StirlingFileStub[], options?: PruneOptions) {
  for (const s of stubs) stored.set(s.id, s);
  return pruneMissingRecentFiles(stubs, options);
}

function stub(overrides: Partial<StirlingFileStub> = {}): StirlingFileStub {
  return {
    id: "file-1" as FileId,
    name: "report.pdf",
    type: "application/pdf",
    size: 100,
    lastModified: 5000,
    isLeaf: true,
    originalFileId: "file-1",
    versionNumber: 1,
    toolHistory: [],
    ...overrides,
  };
}

beforeEach(() => {
  disk.supported = true;
  disk.present = new Set(["C:/docs/kept.pdf"]);
  disk.unreachable = new Set();
  setting.removeMissing = false;
  setting.otherWindows = false;
  stored.clear();
  vi.clearAllMocks();
});

describe("hasLocalRecord", () => {
  it("rejects the synthetic server and share stubs", () => {
    expect(hasLocalRecord(stub({ id: "server-12" as FileId }))).toBe(false);
    expect(hasLocalRecord(stub({ id: "shared-abc" as FileId }))).toBe(false);
    expect(hasLocalRecord(stub())).toBe(true);
  });
});

describe("pruneMissingRecentFiles", () => {
  it("passes everything through off the desktop app", async () => {
    disk.supported = false;
    const stubs = [stub({ localFilePath: "C:/docs/gone.pdf" })];
    expect(await prune(stubs)).toBe(stubs);
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
  });

  it("leaves files whose disk original is still there", async () => {
    const stubs = [stub({ localFilePath: "C:/docs/kept.pdf" })];
    const result = await prune(stubs);
    expect(result).toHaveLength(1);
    expect(result[0].localFilePath).toBe("C:/docs/kept.pdf");
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
  });

  it("deletes a pristine passthrough whose disk file was removed", async () => {
    const stubs = [
      stub({ id: "gone" as FileId, localFilePath: "C:/docs/gone.pdf" }),
      stub({ id: "kept" as FileId, localFilePath: "C:/docs/kept.pdf" }),
    ];
    const result = await prune(stubs);
    expect(result.map((s) => s.id)).toEqual(["kept"]);
    expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith(["gone"]);
  });

  it("keeps an edited file but detaches its dead disk link", async () => {
    const stubs = [
      stub({
        id: "edited" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        versionNumber: 3,
        toolHistory: [{ toolId: "split", timestamp: 1 }],
      }),
    ];
    const result = await prune(stubs);
    expect(result).toHaveLength(1);
    expect(result[0].localFilePath).toBeUndefined();
    expect(result[0].diskSyncedSize).toBeUndefined();
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    expect(updateFileMetadata).toHaveBeenCalledWith(
      "edited",
      expect.objectContaining({ localFilePath: undefined }),
    );
  });

  it("records where a detached file used to live", async () => {
    const stubs = [
      stub({
        id: "edited" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        versionNumber: 3,
      }),
    ];
    const result = await prune(stubs);
    // Without this the "not on disk" state dies with the toast that announced it.
    expect(result[0].orphanedFilePath).toBe("C:/docs/gone.pdf");
    expect(updateFileMetadata).toHaveBeenCalledWith(
      "edited",
      expect.objectContaining({ orphanedFilePath: "C:/docs/gone.pdf" }),
    );
  });

  it("keeps a version-history root even though it looks like a passthrough", async () => {
    // A v1 root has no tool history of its own so it reads as pristine, but later
    // versions point at it: deleting it takes "revert to original" with them.
    const stubs = [
      stub({
        id: "root" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        isLeaf: false,
      }),
    ];
    const result = await prune(stubs);
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    expect(result).toHaveLength(1);
    expect(result[0].localFilePath).toBeUndefined();
    expect(result[0].orphanedFilePath).toBe("C:/docs/gone.pdf");
  });

  it("never touches the synthetic server and share stubs", async () => {
    const stubs = [
      stub({ id: "server-7" as FileId, localFilePath: "C:/docs/gone.pdf" }),
      stub({ id: "shared-x" as FileId, localFilePath: "C:/docs/gone.pdf" }),
    ];
    const result = await prune(stubs);
    expect(result).toHaveLength(2);
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    expect(updateFileMetadata).not.toHaveBeenCalled();
  });

  it("keeps a file with unsaved edits even though its disk file is gone", async () => {
    const stubs = [
      stub({
        id: "dirty" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        isDirty: true,
      }),
    ];
    const result = await prune(stubs);
    expect(result).toHaveLength(1);
    expect(result[0].localFilePath).toBeUndefined();
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
  });

  it("never touches a server-backed file here", async () => {
    const stubs = [
      stub({
        id: "server-backed" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        remoteStorageId: 42,
      }),
    ];
    const result = await prune(stubs);
    expect(result).toHaveLength(1);
    expect(result[0].localFilePath).toBe("C:/docs/gone.pdf");
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
  });

  it("ignores files that never came from disk", async () => {
    const stubs = [stub({ localFilePath: undefined })];
    expect(await prune(stubs)).toBe(stubs);
  });

  describe("a file the user still has open", () => {
    const openStub = () =>
      stub({ id: "open" as FileId, localFilePath: "C:/docs/gone.pdf" });

    it("is kept and detached rather than deleted under the user", async () => {
      const onOpenFilesDetached = vi.fn();
      const result = await prune([openStub()], {
        openFileIds: new Set(["open" as FileId]),
        onOpenFilesDetached,
      });

      // Deleting it would leave a document on screen that exists nowhere.
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
      expect(result).toHaveLength(1);
      expect(result[0].localFilePath).toBeUndefined();
      // The id and old path go with it: the caller has to apply the same detach
      // to the workbench stub, or every save path keeps writing to the dead path.
      expect(onOpenFilesDetached).toHaveBeenCalledWith([
        { id: "open", name: "report.pdf", path: "C:/docs/gone.pdf" },
      ]);
    });

    it("would have been deleted had it not been open", async () => {
      const result = await prune([openStub()]);
      expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith(["open"]);
      expect(result).toHaveLength(0);
    });

    it("says nothing when the open file's disk original is fine", async () => {
      const onOpenFilesDetached = vi.fn();
      await prune(
        [stub({ id: "open" as FileId, localFilePath: "C:/docs/kept.pdf" })],
        { openFileIds: new Set(["open" as FileId]), onOpenFilesDetached },
      );
      expect(onOpenFilesDetached).not.toHaveBeenCalled();
    });

    it("reports every open file lost in one go", async () => {
      const onOpenFilesDetached = vi.fn();
      await prune(
        [
          stub({
            id: "a" as FileId,
            name: "a.pdf",
            localFilePath: "C:/docs/a.pdf",
          }),
          stub({
            id: "b" as FileId,
            name: "b.pdf",
            localFilePath: "C:/docs/b.pdf",
          }),
        ],
        {
          openFileIds: new Set(["a" as FileId, "b" as FileId]),
          onOpenFilesDetached,
        },
      );
      expect(onOpenFilesDetached).toHaveBeenCalledWith([
        { id: "a", name: "a.pdf", path: "C:/docs/a.pdf" },
        { id: "b", name: "b.pdf", path: "C:/docs/b.pdf" },
      ]);
    });
  });

  describe("with remove-missing switched on", () => {
    beforeEach(() => {
      setting.removeMissing = true;
    });

    const edited = (overrides: Partial<StirlingFileStub> = {}) =>
      stub({
        id: "edited" as FileId,
        localFilePath: "C:/docs/gone.pdf",
        versionNumber: 3,
        parentFileId: "v2" as FileId,
        toolHistory: [{ toolId: "split", timestamp: 1 }],
        isDirty: false,
        ...overrides,
      });

    const detached = (overrides: Partial<StirlingFileStub> = {}) =>
      edited({
        localFilePath: undefined,
        orphanedFilePath: "C:/docs/gone.pdf",
        ...overrides,
      });

    it("deletes an edited file and its superseded versions", async () => {
      orphanedAncestorIds.mockResolvedValueOnce([
        "v2" as FileId,
        "v1" as FileId,
      ]);
      const result = await prune([edited()]);
      expect(result).toHaveLength(0);
      expect(orphanedAncestorIds).toHaveBeenCalledWith(["edited"], new Set());
      expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith([
        "edited",
        "v2",
        "v1",
      ]);
      expect(updateFileMetadata).not.toHaveBeenCalled();
    });

    it("still keeps a file with unsaved edits", async () => {
      const result = await prune([edited({ isDirty: true })]);
      expect(result).toHaveLength(1);
      expect(result[0].orphanedFilePath).toBe("C:/docs/gone.pdf");
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("still only detaches a file that is open", async () => {
      const result = await prune([edited()], {
        openFileIds: new Set(["edited" as FileId]),
      });
      expect(result).toHaveLength(1);
      expect(result[0].localFilePath).toBeUndefined();
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("deletes a record detached earlier once it is closed", async () => {
      const detached = edited({
        localFilePath: undefined,
        orphanedFilePath: "C:/docs/gone.pdf",
      });

      const whileOpen = await prune([detached], {
        openFileIds: new Set(["edited" as FileId]),
      });
      expect(whileOpen).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();

      const closed = await prune([detached]);
      expect(closed).toHaveLength(0);
      expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith(["edited"]);
    });

    it("keeps a version-history root", async () => {
      const result = await prune([edited({ isLeaf: false })]);
      expect(result).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a detached record that has unsaved edits", async () => {
      const stubs = [
        edited({
          localFilePath: undefined,
          orphanedFilePath: "C:/docs/gone.pdf",
          isDirty: true,
        }),
      ];
      expect(await prune(stubs)).toBe(stubs);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps an edit whose saved state was never recorded", async () => {
      const stubs = [detached({ isDirty: undefined })];
      expect(await prune(stubs)).toBe(stubs);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a file that was only missing for a moment", async () => {
      vi.mocked(getDiskFileState).mockResolvedValueOnce({
        availability: "gone",
      });
      disk.present.add("C:/docs/gone.pdf");
      const [kept] = await prune([edited()]);
      expect(kept.localFilePath).toBe("C:/docs/gone.pdf");
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
      expect(updateFileMetadata).not.toHaveBeenCalled();
    });

    it("keeps a file the app is writing itself", async () => {
      beginSelfWrite("C:/docs/gone.pdf");
      try {
        expect(await prune([edited()])).toHaveLength(1);
      } finally {
        endSelfWrite("C:/docs/gone.pdf");
      }
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a file edited while its disk state was checked", async () => {
      const stub = edited();
      const pending = pruneMissingRecentFiles([stub]);
      stored.set(stub.id, { ...stub, isDirty: true });
      expect(await pending).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a file opened while its disk state was checked", async () => {
      const result = await prune([edited()], {
        currentOpenFileIds: () => new Set(["edited" as FileId]),
      });
      expect(result).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("spares the history of an open older version", async () => {
      await prune([edited()], {
        currentOpenFileIds: () => new Set(["v2" as FileId]),
      });
      expect(orphanedAncestorIds).toHaveBeenCalledWith(
        ["edited"],
        new Set(["v2"]),
      );
    });

    it("keeps a file opened while its history was being collected", async () => {
      const open = new Set<FileId>();
      orphanedAncestorIds.mockImplementationOnce(async () => {
        open.add("edited" as FileId);
        return ["v2" as FileId];
      });
      const result = await prune([edited()], {
        currentOpenFileIds: () => open,
      });
      expect(result).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps the history of an older version opened during the collection", async () => {
      const open = new Set<FileId>();
      orphanedAncestorIds
        .mockImplementationOnce(async () => {
          open.add("v2" as FileId);
          return ["v2" as FileId, "v1" as FileId];
        })
        .mockImplementationOnce(async () => []);
      await prune([edited()], { currentOpenFileIds: () => open });
      expect(orphanedAncestorIds).toHaveBeenLastCalledWith(
        ["edited"],
        new Set(["v2"]),
      );
      expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith(["edited"]);
    });

    it("keeps a file when another window opens during the checks", async () => {
      const { otherEditorWindowsOpen } =
        await import("@editor/services/missingRecentFilesSetting");
      vi.mocked(otherEditorWindowsOpen)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      expect(await prune([edited()])).toHaveLength(1);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a record in the list when deleting it fails", async () => {
      expectConsole.error(/delete failed/);
      deleteMultipleStirlingFiles.mockRejectedValueOnce(new Error("disk full"));
      const result = await prune([edited()]);
      expect(result).toHaveLength(1);
    });

    it("shows a location that went offline during the second check", async () => {
      vi.mocked(getDiskFileState).mockResolvedValueOnce({
        availability: "gone",
      });
      disk.unreachable.add("C:/docs/gone.pdf");
      const [kept] = await prune([edited()]);
      expect(kept.diskUnavailableReason).toBe("offline");
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    it("keeps a detached record whose original is back", async () => {
      disk.present.add("C:/docs/gone.pdf");
      const stubs = [detached()];
      expect(await prune(stubs)).toBe(stubs);
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });

    describe("while another window is open", () => {
      beforeEach(() => {
        setting.otherWindows = true;
      });

      it("only detaches an edited file, which that window may have open", async () => {
        const [kept] = await prune([edited()]);
        expect(kept.orphanedFilePath).toBe("C:/docs/gone.pdf");
        expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
      });

      it("leaves a detached record for a later pass", async () => {
        const stubs = [detached()];
        expect(await prune(stubs)).toBe(stubs);
        expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
      });

      it("still deletes an untouched original", async () => {
        const result = await prune([
          stub({ localFilePath: "C:/docs/gone.pdf" }),
        ]);
        expect(result).toHaveLength(0);
        expect(deleteMultipleStirlingFiles).toHaveBeenCalledWith(["file-1"]);
      });
    });

    it("keeps a file whose location is only unreachable", async () => {
      disk.unreachable.add("/Volumes/Backup/edited.pdf");
      const [kept] = await prune([
        edited({ localFilePath: "/Volumes/Backup/edited.pdf" }),
      ]);
      expect(kept.diskUnavailableReason).toBe("offline");
      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
    });
  });

  it("leaves a detached record alone with the setting off", async () => {
    const stubs = [
      stub({ orphanedFilePath: "C:/docs/gone.pdf", versionNumber: 2 }),
    ];
    expect(await prune(stubs)).toBe(stubs);
    expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
  });

  describe("a location we could not look at", () => {
    it("keeps a pristine record whose volume is unreachable", async () => {
      disk.unreachable.add("/Volumes/Backup/report.pdf");

      const kept = await prune([
        stub({
          id: "a" as FileId,
          name: "report.pdf",
          localFilePath: "/Volumes/Backup/report.pdf",
        }),
      ]);

      expect(deleteMultipleStirlingFiles).not.toHaveBeenCalled();
      expect(updateFileMetadata).not.toHaveBeenCalled();
      expect(kept[0].localFilePath).toBe("/Volumes/Backup/report.pdf");
    });

    it("marks the record so the list can say why disk looks quiet", async () => {
      disk.unreachable.add("/Volumes/Backup/report.pdf");

      const [marked] = await prune([
        stub({
          id: "a" as FileId,
          name: "report.pdf",
          localFilePath: "/Volumes/Backup/report.pdf",
        }),
      ]);

      expect(marked.diskUnavailableReason).toBe("offline");
    });

    it("clears the mark once the location comes back", async () => {
      disk.present.add("/Volumes/Backup/report.pdf");

      const [healed] = await prune([
        stub({
          id: "a" as FileId,
          name: "report.pdf",
          localFilePath: "/Volumes/Backup/report.pdf",
          diskUnavailableReason: "offline",
        }),
      ]);

      expect(healed.diskUnavailableReason).toBeUndefined();
    });

    it("does not detach an open file just because disk went quiet", async () => {
      disk.unreachable.add("/Volumes/Backup/report.pdf");
      const onOpenFilesDetached = vi.fn();

      await prune(
        [
          stub({
            id: "a" as FileId,
            name: "report.pdf",
            localFilePath: "/Volumes/Backup/report.pdf",
          }),
        ],
        { openFileIds: new Set(["a" as FileId]), onOpenFilesDetached },
      );

      expect(onOpenFilesDetached).not.toHaveBeenCalled();
    });
  });
});
