import { afterEach, describe, expect, it, vi } from "vitest";

const { invoke, mountedFolders, processingFolders, stubs } = vi.hoisted(() => ({
  invoke: vi.fn(),
  mountedFolders: vi.fn(),
  processingFolders: vi.fn(),
  stubs: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@editor/services/localFolderStorage", () => ({
  localFolderStorage: { getAllFolders: mountedFolders },
}));
vi.mock("@editor/services/localProcessingFolderStorage", () => ({
  localProcessingFolderStorage: { folders: processingFolders },
}));
vi.mock("@editor/services/fileStorage", () => ({
  fileStorage: { getAllStirlingFileStubs: stubs },
}));

import { migrateLegacyFsGrants } from "@editor/services/legacyFsGrants";

function pending(value: boolean) {
  invoke.mockImplementation((command: string) =>
    Promise.resolve(command === "legacy_fs_grants_pending" ? value : true),
  );
}

describe("migrateLegacyFsGrants", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("sends each recorded folder and linked file once", async () => {
    pending(true);
    mountedFolders.mockResolvedValue([
      { id: "a", directory: "/docs" },
      { id: "b" },
    ]);
    processingFolders.mockResolvedValue([
      { id: "c", directory: "/docs" },
      { id: "d", directory: "/inbox" },
    ]);
    stubs.mockResolvedValue([
      { id: "1", localFilePath: "/docs/a.pdf" },
      { id: "2" },
      { id: "3", localFilePath: "/docs/a.pdf" },
    ]);

    await migrateLegacyFsGrants();

    expect(invoke).toHaveBeenCalledWith("migrate_legacy_fs_grants", {
      files: ["/docs/a.pdf"],
      folders: ["/docs", "/inbox"],
    });
  });

  it("reads nothing once the migration has run", async () => {
    pending(false);

    await migrateLegacyFsGrants();

    expect(mountedFolders).not.toHaveBeenCalled();
    expect(stubs).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith(
      "migrate_legacy_fs_grants",
      expect.anything(),
    );
  });

  it("still makes the call when a store cannot be read", async () => {
    pending(true);
    mountedFolders.mockRejectedValue(new Error("blocked"));
    processingFolders.mockResolvedValue([{ id: "d", directory: "/inbox" }]);
    stubs.mockRejectedValue(new Error("blocked"));

    await migrateLegacyFsGrants();

    expect(invoke).toHaveBeenCalledWith("migrate_legacy_fs_grants", {
      files: [],
      folders: ["/inbox"],
    });
  });
});
