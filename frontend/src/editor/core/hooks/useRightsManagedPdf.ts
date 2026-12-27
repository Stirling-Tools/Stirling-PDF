import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  enablePurview,
  loadPurview,
  purview,
  purviewEnabled,
  purviewRevision,
  subscribePurview,
} from "@editor/services/purview";
import type { OpenedRightsManagedPdf } from "@editor/services/rightsManagedPdf";

export type RightsManagedPdfState =
  | { status: "checking" }
  | { status: "none" }
  | { status: "locked" }
  | { status: "opened"; opened: OpenedRightsManagedPdf };

const NONE: RightsManagedPdfState = { status: "none" };

/** Re-renders on Purview changes; there are none while the server has it off. */
export function usePurviewRevision(): number {
  return useSyncExternalStore(
    subscribePurview,
    purviewRevision,
    purviewRevision,
  );
}

/**
 * Turns Purview on once the server's config says so, before children read any file.
 * Called at startup, which also keeps these hooks out of a chunk of their own.
 */
export function usePurviewSwitch(on: boolean): void {
  useLayoutEffect(() => {
    if (on) enablePurview();
  }, [on]);
}

/** Whether a file is Purview protected and opened. Always "none", without reading it, when off. */
export function useRightsManagedPdf(
  file: File | null | undefined,
  { openWithOnlyAccount = false }: { openWithOnlyAccount?: boolean } = {},
): RightsManagedPdfState {
  usePurviewRevision();
  const enabled = purviewEnabled();
  const [detected, setDetected] = useState<{
    file: File;
    isProtected: boolean;
  } | null>(null);

  useEffect(() => {
    if (!file || !enabled) return;
    let cancelled = false;
    loadPurview()
      .then((module) => module?.isMicrosoftProtectedPdf(file) ?? false)
      .then(
        (isProtected) => {
          if (!cancelled) setDetected({ file, isProtected });
        },
        // Stays "checking": a file nothing could check must not read as unprotected.
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, [file, enabled]);

  const opened = purview()?.getOpenedRightsManagedPdf(file);
  const locked =
    !!file && !opened && detected?.file === file && detected.isProtected;
  useEffect(() => {
    if (openWithOnlyAccount && locked && file)
      void purview()?.openWithOnlyConnectedAccount(file);
  }, [openWithOnlyAccount, locked, file]);

  if (!file || !enabled) return NONE;
  if (opened) return { status: "opened", opened };
  if (detected?.file !== file) return { status: "checking" };
  return detected.isProtected ? { status: "locked" } : NONE;
}

export function useRightsManagedThumbnail(
  file: Blob | string | null | undefined,
): string | undefined {
  usePurviewRevision();
  return purview()?.getRightsManagedThumbnail(file);
}

export interface RightsManagedExport {
  protectFile: (plain: File) => Promise<File>;
  protectBytes: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
}

export function useRightsManagedExport(
  opened: OpenedRightsManagedPdf | null,
): RightsManagedExport | undefined {
  return useMemo(() => {
    const module = purview();
    if (!opened || !module) return undefined;
    return {
      protectFile: (plain: File) => module.protectLikeOriginal(opened, plain),
      protectBytes: async (bytes: ArrayBuffer) =>
        (
          await module.protectLikeOriginal(
            opened,
            new File([bytes], opened.original.name, {
              type: "application/pdf",
            }),
            { remember: false },
          )
        ).arrayBuffer(),
    };
  }, [opened]);
}
