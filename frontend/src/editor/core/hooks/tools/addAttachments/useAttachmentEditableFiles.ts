import { useEffect, useMemo, useState } from "react";
import { usePurviewRevision } from "@editor/hooks/useRightsManagedPdf";
import { loadPurview, purview, purviewEnabled } from "@editor/services/purview";
import type { StirlingFile } from "@editor/types/fileContext";

const SAVE_ENDPOINT = "/api/v1/misc/batch-process-attachments";

/** The files whose attachments may be changed; every file, unread, while Purview is off. */
export function useAttachmentEditableFiles(
  files: StirlingFile[],
): StirlingFile[] {
  const rightsRevision = usePurviewRevision();
  const enabled = purviewEnabled();
  const [withoutPurview, setWithoutPurview] = useState<
    ReadonlySet<StirlingFile>
  >(() => new Set());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const detectAll = async () => {
      const module = await loadPurview();
      const detected = await Promise.all(
        files.map((file) => module?.isMicrosoftProtectedPdf(file)),
      );
      if (!cancelled)
        setWithoutPurview(
          new Set(files.filter((_, index) => !detected[index])),
        );
    };
    detectAll().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [files, enabled]);

  return useMemo(
    () =>
      enabled
        ? files.filter((file) =>
            purview()?.getOpenedRightsManagedPdf(file)
              ? purview()?.rightsManagedToolAccepts(SAVE_ENDPOINT, file.fileId)
              : withoutPurview.has(file),
          )
        : files,
    [enabled, files, withoutPurview, rightsRevision],
  );
}
