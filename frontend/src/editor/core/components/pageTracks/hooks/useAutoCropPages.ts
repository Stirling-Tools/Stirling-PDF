import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { alert } from "@editor/components/toast";
import {
  autoCropPageCrops,
  DEFAULT_AUTO_CROP_OPTIONS,
  type AutoCropOptions,
} from "@editor/services/autoCropService";
import { FileId } from "@editor/types/file";
import {
  PageCrop,
  SourceTrackPage,
  TrackWorkspace,
  allPages,
  isSourcePage,
} from "@editor/components/pageTracks/types";
import { asPdfSource } from "@editor/components/pageTracks/trackFileKind";
import { getPdfAccess } from "@editor/services/pdfAccessService";
import { purview } from "@editor/services/purview";

export interface PageCropChange {
  pageId: string;
  crop: PageCrop;
}

/**
 * Auto crops of `pages`, all from `file`: each page cropped to its content.
 * Pages with nothing on them get no entry.
 */
export async function autoCropFilePages(
  file: File,
  pages: readonly SourceTrackPage[],
  options: AutoCropOptions,
  signal?: AbortSignal,
): Promise<PageCropChange[]> {
  const source = await asPdfSource(purview()?.workingCopyOf(file) ?? file);
  const crops = await autoCropPageCrops(
    source,
    options,
    pages.map((page) => page.sourcePageNumber - 1),
    signal,
    getPdfAccess(file)?.password,
  );
  return pages.flatMap((page) => {
    const crop = crops.get(page.sourcePageNumber - 1);
    return crop ? [{ pageId: page.id, crop }] : [];
  });
}

/**
 * The pages a run crops: every PDF page, or the selection when the options
 * ask for it and something is selected, less those already cropped unless
 * the options overwrite crops. `alreadyCropped` counts the ones left out.
 */
export function autoCropTargets(
  workspace: TrackWorkspace,
  selectedIds: ReadonlySet<string>,
  options: AutoCropOptions,
): { targets: SourceTrackPage[]; alreadyCropped: number } {
  const onlySelected = options.pages === "selected" && selectedIds.size > 0;
  const chosen = allPages(workspace)
    .filter(isSourcePage)
    .filter((page) => !onlySelected || selectedIds.has(page.id));
  const targets = options.overwrite
    ? chosen
    : chosen.filter((page) => !page.crop);
  return { targets, alreadyCropped: chosen.length - targets.length };
}

/**
 * `changes` less those for pages that were removed, or whose crop was edited,
 * since `before` was taken: auto crop takes long enough on a big file for
 * the user to crop a page by hand meanwhile, and that crop wins.
 */
export function dropChangesToEditedPages(
  changes: readonly PageCropChange[],
  before: ReadonlyMap<string, PageCrop | undefined>,
  workspace: TrackWorkspace,
): PageCropChange[] {
  const now = new Map(allPages(workspace).map((page) => [page.id, page]));
  return changes.filter((change) => {
    const page = now.get(change.pageId);
    return page !== undefined && page.crop === before.get(change.pageId);
  });
}

/**
 * Runs auto crop with the menu's options, and hands the crops back as one
 * edit. Blank pages, and pages whose file has closed or can't be read, are
 * left as they are.
 */
export function useAutoCropPages({
  workspace,
  selectedIds,
  getFile,
  onCrops,
}: {
  workspace: TrackWorkspace;
  selectedIds: ReadonlySet<string>;
  getFile: (id: FileId) => File | undefined;
  onCrops: (changes: PageCropChange[]) => void;
}) {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const [options, setOptions] = useState(DEFAULT_AUTO_CROP_OPTIONS);

  const run = useCallback(async () => {
    if (runningRef.current) return;
    const { targets, alreadyCropped } = autoCropTargets(
      workspace,
      selectedIds,
      options,
    );
    if (targets.length === 0) {
      if (alreadyCropped) {
        alert({
          alertType: "neutral",
          title: t(
            "pageTracks.autoCrop.allCroppedTitle",
            "These pages are already cropped",
          ),
          body: t(
            "pageTracks.autoCrop.allCroppedBody",
            "Tick “Overwrite existing crops” to crop them again.",
          ),
        });
      }
      return;
    }
    const byFile = new Map<FileId, SourceTrackPage[]>();
    for (const page of targets) {
      const list = byFile.get(page.sourceFileId) ?? [];
      list.push(page);
      byFile.set(page.sourceFileId, list);
    }

    const before = new Map(targets.map((page) => [page.id, page.crop]));
    runningRef.current = true;
    setRunning(true);
    const changes: PageCropChange[] = [];
    let failed = 0;
    try {
      for (const [fileId, pages] of byFile) {
        const file = getFile(fileId);
        if (!file) {
          failed += pages.length;
          continue;
        }
        try {
          changes.push(...(await autoCropFilePages(file, pages, options)));
        } catch (error) {
          console.error("[PageTracks] auto crop failed", error);
          failed += pages.length;
        }
      }
      const untouched = dropChangesToEditedPages(
        changes,
        before,
        workspaceRef.current,
      );
      if (untouched.length) onCrops(untouched);
      if (failed) {
        alert({
          alertType: "warning",
          title: t(
            "pageTracks.autoCrop.failedTitle",
            "Some pages weren't cropped",
          ),
          body: t(
            "pageTracks.autoCrop.failedBody",
            "{{count}} pages couldn't be read.",
            { count: failed },
          ),
        });
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, [options, workspace, selectedIds, getFile, onCrops, t]);

  return { run, running, options, setOptions };
}

/**
 * `save`, refused with a message while an auto crop runs. A save snapshots
 * the pages, so crops that land after the snapshot are lost with the pages
 * the save replaces. Resolves null when refused, which every save route
 * (the bar, Save and Close, the leave prompt, an export) treats as a save
 * that did not happen.
 */
export function useSaveOutsideAutoCrop<Args extends unknown[], Saved>(
  autoCropRunning: boolean,
  save: (...args: Args) => Promise<Saved | null>,
): (...args: Args) => Promise<Saved | null> {
  const { t } = useTranslation();
  return useCallback(
    async (...args: Args) => {
      if (autoCropRunning) {
        alert({
          alertType: "neutral",
          title: t(
            "pageTracks.autoCrop.saveWaitTitle",
            "Auto crop is still running",
          ),
          body: t(
            "pageTracks.autoCrop.saveWaitBody",
            "Save once it finishes, so its crops are included.",
          ),
        });
        return null;
      }
      return save(...args);
    },
    [autoCropRunning, save, t],
  );
}
