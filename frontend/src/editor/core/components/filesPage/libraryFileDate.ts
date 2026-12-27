import type { FilesPageTab } from "@editor/contexts/FilesPageContext";
import type { StirlingFileStub } from "@editor/types/fileContext";

/** Recents uses the later of ingestion and last open; an unknown date sorts before known dates in ascending order. */
export function libraryFileDate(
  file: Pick<StirlingFileStub, "createdAt" | "lastModified" | "lastOpenedAt">,
  tab?: FilesPageTab,
): number {
  if (tab === "recent")
    return Math.max(file.createdAt ?? 0, file.lastOpenedAt ?? 0);
  return file.lastModified ?? 0;
}
